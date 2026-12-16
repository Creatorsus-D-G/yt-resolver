'use strict';

/* ============================================================
   wiki.js — Integración con Among Us Creators Wiki + fuentes cruzadas
   Lectura pública vía API (origin=*). Sin login ni escritura.
   ============================================================ */

const WIKI = {
  name: 'Among Us Creators Wiki',
  base: 'https://amongtubers.miraheze.org',
  api: 'https://amongtubers.miraheze.org/w/api.php',
  icon: 'https://amongtubers.miraheze.org/wiki/Archivo:Among_Wiki_Logo_(Navidad).png',
  category: 'Categoría:YouTubers',
  normalizeTitle(s) { return (s || '').trim().replace(/\s+/g, '_'); },
  pageUrl(title) { return this.base + '/wiki/' + encodeURIComponent(title); },
  editUrl(title) { return this.base + '/w/index.php?title=' + encodeURIComponent(title) + '&action=edit'; }
};

const CROSS_SITES = [
  { label: 'Creatorsus Labs', url: 'https://creatorsus-d-g.github.io' },
  { label: 'LeonelB2840 (portfolio)', url: 'https://leonelb2840-design.github.io' }
];

let wikiState = { article: null, links: [], verdicts: {}, data: null, rawInput: '' };

/* ---------- API con fallback a proxies ---------- */
async function wikiAPI(params) {
  const qs = new URLSearchParams(Object.assign({ format: 'json', origin: '*' }, params)).toString();
  const url = WIKI.api + '?' + qs;
  try {
    return await fetchJSON(url, CFG.WIKI_TIMEOUT);
  } catch (e) {
    for (const p of CORS_PROXIES) {
      try { return await fetchJSON(p(url), CFG.WIKI_TIMEOUT); } catch {}
    }
    throw new Error('Wiki inaccesible (' + e.message + ')');
  }
}

/* ---------- Búsqueda / existencia ---------- */
async function wikiCheckExists(title) {
  const d = await wikiAPI({ action: 'query', titles: title });
  const pages = (d.query && d.query.pages) || {};
  const first = pages[Object.keys(pages)[0]];
  return {
    exists: !!first && first.missing === undefined,
    title: (first && first.title) || title,
    pageid: (first && first.pageid) || null
  };
}

async function wikiSearch(name) {
  const d = await wikiAPI({
    action: 'query', generator: 'search', gsrsearch: name, gsrlimit: 6, gsrnamespace: 0,
    prop: 'info|pageimages|extracts', inprop: 'url',
    exintro: 1, explaintext: 1, exsentences: 2, piprop: 'thumbnail', pithumbsize: 80
  });
  const pages = d.query && d.query.pages ? Object.values(d.query.pages) : [];
  pages.sort((a, b) => (a.index || 0) - (b.index || 0));
  return pages.map(p => ({
    title: p.title, pageid: p.pageid,
    url: p.fullurl || WIKI.pageUrl(p.title),
    extract: p.extract || '', thumb: p.thumbnail && p.thumbnail.source, touched: p.touched
  }));
}

// Buscar páginas que ENLAZAN a una URL externa (núcleo MediaWiki, sin CirrusSearch)
async function wikiExtUrlUsage(euquery) {
  const d = await wikiAPI({ action: 'query', list: 'exturlusage', euquery, eulimit: 20, euprop: 'title|url' });
  return ((d.query && d.query.exturlusage) || []).map(x => ({ title: x.title, ns: x.ns, url: x.url }));
}

// Cadena de fallback: título exacto → nombre → enlaces @ → enlaces ID
async function wikiFindArticle(data, rawInput) {
  const cands = [];
  const add = (title, ns, src) => {
    if (title && !cands.some(c => c.title === title)) cands.push({ title, ns: ns || 0, src });
  };
  try { const ex = await wikiCheckExists(WIKI.normalizeTitle(data.name)); if (ex.exists) add(ex.title, 0, 'título exacto'); } catch {}
  try { const rs = await wikiSearch(data.name); rs.forEach(r => add(r.title, 0, 'nombre')); } catch {}
  const q = parseInput(rawInput || '');
  const handle = q && q.kind === 'handle' ? q.value : null;
  if (handle) {
    try { const ex = await wikiCheckExists(WIKI.normalizeTitle(handle)); if (ex.exists) add(ex.title, 0, 'título handle'); } catch {}
    try { const ls = await wikiExtUrlUsage('youtube.com/@' + handle); ls.forEach(l => add(l.title, l.ns, 'enlace @')); } catch {}
  }
  try { const ls = await wikiExtUrlUsage('youtube.com/channel/' + data.id); ls.forEach(l => add(l.title, l.ns, 'enlace ID')); } catch {}
  const best = cands.find(c => c.ns === 0) || cands[0] || null;
  return { best, alts: cands.filter(c => !best || c.title !== best.title) };
}

async function wikiGetArticle(title) {
  const [parsed, meta] = await Promise.all([
    wikiAPI({ action: 'parse', page: title, prop: 'wikitext|categories' }),
    wikiAPI({
      action: 'query', titles: title, prop: 'info|pageimages|extracts', inprop: 'url',
      exintro: 1, explaintext: 1, exsentences: 3, piprop: 'thumbnail', pithumbsize: 120
    })
  ]);
  if (parsed.error) throw new Error(parsed.error.info || 'Página no encontrada');
  const wikitext = (parsed.parse.wikitext && parsed.parse.wikitext['*']) || '';
  const cats = (parsed.parse.categories || []).map(c => c['*'] || c.category).filter(Boolean);
  const page = meta.query && meta.query.pages ? Object.values(meta.query.pages)[0] : {};
  return {
    title: parsed.parse.title, pageid: parsed.parse.pageid,
    url: page.fullurl || WIKI.pageUrl(title), editUrl: WIKI.editUrl(title),
    wikitext, categories: cats,
    extract: page.extract || '', thumb: page.thumbnail && page.thumbnail.source,
    touched: page.touched, revid: parsed.parse.revid
  };
}

async function wikiCategoryMembers() {
  const d = await wikiAPI({ action: 'query', list: 'categorymembers', cmtitle: WIKI.category, cmnamespace: 0, cmlimit: 100 });
  return ((d.query && d.query.categorymembers) || []).map(m => m.title);
}

/* ---------- Enlaces YT en wikitext ---------- */
function wikiExtractLinks(wikitext) {
  const urls = wikitext.match(/https?:\/\/[^\s\]\|<>"'{}]+/g) || [];
  const seen = new Set(); const out = [];
  for (let u of urls) {
    u = u.replace(/[.,;:)]+$/, '');
    if (!/(?:youtube\.com|youtu\.be)/i.test(u)) continue;
    const q = parseInput(u);
    if (!q) continue;
    const key = q.kind + ':' + q.value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url: u, q });
  }
  return out;
}

function wikiInitialVerdict(link, data, rawInput) {
  if (!data) return 'unknown';
  if (link.q.kind === 'id') return link.q.value === data.id ? 'match' : 'other';
  if (link.q.kind === 'handle') {
    const iq = parseInput(rawInput || '');
    if (iq && iq.kind === 'handle' && norm(iq.value) === norm(link.q.value)) return 'match';
  }
  return 'unknown';
}

async function wikiVerifyLinks(links, data) {
  if (!data) throw new Error('Resuelve un canal primero para comparar.');
  const lists = await loadInstances();
  const out = [];
  for (const l of links) {
    if (l.q.kind === 'id') { out.push({ url: l.url, verdict: l.q.value === data.id ? 'match' : 'other' }); continue; }
    try {
      const r = l.q.kind === 'video' ? await resolveVideoToChannel(l.q, lists) : await resolveSingle(l.q, lists);
      out.push({ url: l.url, verdict: r.data.id === data.id ? 'match' : 'other' });
    } catch { out.push({ url: l.url, verdict: 'error' }); }
  }
  return out;
}

/* ---------- Cross-check: YouTube + sitios relacionados ---------- */
async function wikiFetchHTML(url) {
  try {
    const r = await fetchT(url, CFG.WIKI_TIMEOUT);
    if (r.ok) return await r.text();
  } catch {}
  for (const p of CORS_PROXIES) {
    try { const r = await fetchT(p(url), CFG.WIKI_TIMEOUT); if (r.ok) return await r.text(); } catch {}
  }
  throw new Error('no accesible');
}

async function wikiCrossCheckYouTube(id) {
  const html = await wikiFetchHTML('https://www.youtube.com/channel/' + id + '?hl=en');
  const hm = matchFirst(html, [
    /"vanityChannelUrl":"[^"]*?@([A-Za-z0-9._-]+)"/,
    /"urlCanonical":"[^"]*?@([A-Za-z0-9._-]+)"/,
    /"canonicalBaseUrl":"\\?\/@([A-Za-z0-9._-]+)"/
  ]);
  const nm = html.match(/property="og:title" content="([^"]+)"/);
  const sm = html.match(/"subscriberCountText":\{"simpleText":"([^"]+)"/);
  return { handle: hm ? hm[1] : null, name: nm ? unesc(nm[1]) : null, subsText: sm ? sm[1] : null };
}

async function wikiCrossCheckSite(url, data, handles) {
  const html = await wikiFetchHTML(url);
  const low = html.toLowerCase();
  const found = [];
  if (html.includes(data.id)) found.push('ID');
  for (const h of handles) if (h && low.includes(h.toLowerCase())) found.push('@' + h);
  if (data.name && low.includes(data.name.toLowerCase())) found.push('nombre');
  return { found };
}

/* ---------- Generadores de wikitext ---------- */
function wikiSafe(s) { return String(s).replace(/\|/g, '{{!}}'); }

function wikiBuildChannelBlock(d) {
  const link = 'https://www.youtube.com/channel/' + d.id;
  return [
    '== Enlaces ==',
    '* [' + link + ' Canal oficial (enlace permanente)]',
    '',
    '{| class="wikitable"',
    '! Suscriptores !! Vídeos !! Visitas totales !! Verificado',
    '|-',
    '| ' + [d.subs ?? '—', d.videos ?? '—', d.totalViews ?? '—', d.verified ? 'Sí' : '—'].join(' || '),
    '|}',
    '',
    '[[Categoría:YouTubers]]'
  ].join('\n');
}

function wikiBuildTable(items) {
  const rows = items.map(d =>
    '|-\n| ' + wikiSafe(d.name) + ' || [https://www.youtube.com/channel/' + d.id + ' ' + d.id + '] || ' +
    (d.subs ?? '—') + ' || ' + (d.videos ?? '—') + ' || ' + (d.totalViews ?? '—')
  ).join('\n');
  return '{| class="wikitable sortable"\n! Creador !! Canal (ID permanente) !! Suscriptores !! Vídeos !! Visitas\n' + rows + '\n|}';
}

// Borrador de artículo nuevo (de B, con categoría corregida a YouTubers)
function buildWikiEntry(data) {
  const name = data.name || 'Creador';
  const link = 'https://www.youtube.com/channel/' + data.id;
  const subs = typeof data.subs === 'number' ? new Intl.NumberFormat('es').format(data.subs) : null;
  const lines = [
    "'''" + name + "''' es un creador de contenido de Among Us" + (subs ? ' con más de ' + subs + ' suscriptores en YouTube' : '') + '.',
    '',
    '== Información ==',
    "* '''Nombre:''' " + name,
    "* '''Canal de YouTube:''' [" + link + ' ' + name + ']',
    "* '''ID del canal:''' " + data.id,
    subs ? "* '''Suscriptores:''' " + subs : '',
    data.videos != null ? "* '''Vídeos:''' " + data.videos : '',
    data.totalViews != null ? "* '''Visitas totales:''' " + new Intl.NumberFormat('es').format(data.totalViews) : '',
    data.joined ? "* '''Fecha de unión:''' " + fmtDate(data.joined) : '',
    data.verified ? "* '''Verificado:''' Sí" : '',
    '',
    '== Enlaces externos ==',
    '* [' + link + ' Canal oficial en YouTube]',
    '',
    '[[Categoría:YouTubers]]'
  ];
  return lines.filter(Boolean).join('\n');
}

function wikiDate(iso) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('es', { year: 'numeric', month: 'short', day: 'numeric' });
}

/* ---------- Panel ---------- */
function closeWikiPanel() {
  const p = $('wikiPanel'); if (p) p.remove();
  const b = $('btnWiki'); if (b) b.remove();
  wikiState = { article: null, links: [], verdicts: {}, data: null, rawInput: '' };
}

function wikiSpan(text, color) {
  const s = document.createElement('span');
  s.textContent = text;
  s.style.cssText = 'font-size:.72rem;' + (color ? 'color:' + color + ';' : '');
  return s;
}

function wikiChips(container, titles) {
  container.innerHTML = '';
  for (const t of titles.slice(0, 60)) {
    const b = document.createElement('button');
    b.textContent = t;
    b.style.cssText = 'padding:2px 8px;font-size:.7rem;margin:2px;width:auto;background:#2a2a2a;color:var(--text-primary);border:1px solid #444;border-radius:999px;';
    b.addEventListener('click', () => wikiLoadArticle(t));
    container.appendChild(b);
  }
}

async function wikiLoadArticle(title) {
  const body = $('wikiBody');
  if (!body) return;
  body.textContent = 'Cargando artículo…';
  try {
    const art = await wikiGetArticle(title);
    wikiState.article = art;
    wikiState.links = wikiExtractLinks(art.wikitext);
    wikiState.verdicts = {};
    for (const l of wikiState.links) wikiState.verdicts[l.url] = wikiInitialVerdict(l, wikiState.data, wikiState.rawInput);
    wikiRenderArticle(body);
  } catch (e) { body.textContent = '⚠️ ' + e.message; }
}

async function renderWikiPanel(data, rawInput) {
  closeWikiPanel();
  wikiState.data = data;
  wikiState.rawInput = rawInput || '';

  const panel = document.createElement('div');
  panel.id = 'wikiPanel';
  panel.style.cssText = 'margin-top:12px;padding:10px;background:#16162a;border:1px solid #3a3a5c;border-radius:8px;font-size:.8rem;';

  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:8px;';
  const icon = document.createElement('img');
  icon.src = WIKI.icon; icon.alt = '';
  icon.style.cssText = 'width:20px;height:20px;border-radius:4px;';
  icon.onerror = () => icon.replaceWith(document.createTextNode('🧩'));
  head.appendChild(icon);
  const ht = document.createElement('a');
  ht.href = WIKI.base; ht.target = '_blank'; ht.rel = 'noopener';
  ht.textContent = WIKI.name;
  ht.style.cssText = 'color:var(--accent);font-weight:bold;text-decoration:none;';
  head.appendChild(ht);
  const xb = document.createElement('button');
  xb.textContent = '✕';
  xb.style.cssText = 'margin-left:auto;padding:2px 8px;font-size:.7rem;width:auto;background:transparent;color:var(--text-secondary);border:1px solid #333;border-radius:6px;';
  xb.addEventListener('click', closeWikiPanel);
  head.appendChild(xb);
  panel.appendChild(head);

  const searchRow = document.createElement('div');
  searchRow.style.cssText = 'display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap;';
  const si = document.createElement('input');
  si.placeholder = 'Buscar creador en la wiki…';
  si.style.cssText = 'flex:1;min-width:140px;padding:6px;font-size:.75rem;background:#1e1e1e;color:var(--text-primary);border:1px solid #444;border-radius:6px;';
  const sb = document.createElement('button');
  sb.textContent = '🔎'; sb.style.cssText = 'padding:4px 10px;font-size:.75rem;width:auto;';
  const cb = document.createElement('button');
  cb.textContent = '📂 YouTubers'; cb.title = 'Listar la categoría YouTubers';
  cb.style.cssText = 'padding:4px 10px;font-size:.75rem;width:auto;';
  searchRow.append(si, sb, cb);
  panel.appendChild(searchRow);

  const results = document.createElement('div');
  results.style.cssText = 'margin-bottom:6px;';
  panel.appendChild(results);

  const alts = document.createElement('div');
  alts.id = 'wikiAlts'; alts.style.cssText = 'margin-bottom:6px;';
  panel.appendChild(alts);

  const body = document.createElement('div');
  body.id = 'wikiBody'; body.textContent = 'Buscando creador en la wiki…';
  panel.appendChild(body);

  const anchor = $('extraInfo') || resultado;
  anchor.insertAdjacentElement('afterend', panel);

  async function doSearch() {
    const q = si.value.trim(); if (!q) return;
    results.textContent = 'Buscando…';
    try {
      const rs = await wikiSearch(q);
      if (!rs.length) { results.textContent = 'Sin resultados.'; return; }
      wikiChips(results, rs.map(r => r.title));
    } catch (e) { results.textContent = '⚠️ ' + e.message; }
  }
  sb.addEventListener('click', doSearch);
  si.addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
  cb.addEventListener('click', async () => {
    results.textContent = 'Cargando categoría…';
    try {
      const titles = await wikiCategoryMembers();
      if (!titles.length) { results.textContent = 'Categoría vacía.'; return; }
      wikiChips(results, titles);
    } catch (e) { results.textContent = '⚠️ ' + e.message; }
  });

  try {
    const { best, alts: others } = await wikiFindArticle(data, rawInput);
    if (others.length) {
      alts.appendChild(wikiSpan('¿Quizás? ', 'var(--text-secondary)'));
      wikiChips(alts, others.map(o => o.title));
    }
    if (!best) { wikiNotFound(body, data); return; }
    await wikiLoadArticle(best.title);
  } catch (e) { body.textContent = '⚠️ ' + e.message; }
}

function wikiNotFound(body, data) {
  body.innerHTML = '';
  body.appendChild(wikiSpan('No se encontró artículo para «' + data.name + '».', 'var(--text-secondary)'));
  const entry = buildWikiEntry(data);
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;';
  const create = document.createElement('button');
  create.textContent = '✏️ Crear en la wiki';
  create.style.cssText = 'padding:4px 10px;font-size:.75rem;width:auto;background:var(--success);color:#121212;';
  create.addEventListener('click', async () => {
    const ok = await copyText(entry);
    if (ok) create.textContent = '✓ Copiado, abriendo editor…';
    setTimeout(() => window.open(WIKI.editUrl(WIKI.normalizeTitle(data.name)), '_blank', 'noopener'), 300);
  });
  const copy = document.createElement('button');
  copy.textContent = '📋 Copiar wikitext';
  copy.style.cssText = 'padding:4px 10px;font-size:.75rem;width:auto;';
  copy.addEventListener('click', async () => {
    const ok = await copyText(entry);
    copy.textContent = ok ? '✓ Copiado' : '✗ Falló';
    setTimeout(() => { copy.textContent = '📋 Copiar wikitext'; }, 1500);
  });
  row.append(create, copy);
  body.appendChild(row);

  const prev = document.createElement('details');
  prev.style.cssText = 'margin-top:8px;';
  const sum = document.createElement('summary');
  sum.textContent = 'Vista previa del wikitext';
  sum.style.cssText = 'cursor:pointer;font-size:.75rem;color:var(--text-secondary);';
  const pre = document.createElement('pre');
  pre.textContent = entry;
  pre.style.cssText = 'white-space:pre-wrap;font-size:.72rem;margin-top:6px;max-height:200px;overflow:auto;background:#121212;padding:8px;border-radius:4px;';
  prev.append(sum, pre);
  body.appendChild(prev);
}

function wikiRenderLinks(container) {
  container.innerHTML = '';
  if (!wikiState.links.length) {
    container.appendChild(wikiSpan('El artículo no contiene enlaces de YouTube.', 'var(--text-secondary)'));
 const hint = document.createElement('div');
    hint.style.cssText = 'font-size:.7rem;color:var(--text-secondary);margin-top:4px;';
    hint.textContent = 'Parece un borrador (stub). Usa "Copiar wikitext" o "Editar en la wiki" para añadir el enlace permanente del canal.';
    container.appendChild(hint);
    return;
  }
  const map = {
    match: ['✅ mismo canal', 'var(--success)'],
    other: ['❌ otro canal', 'var(--error)'],
    unknown: ['❓ sin verificar', 'var(--text-secondary)'],
    error: ['⚠️ no resoluble', '#f0a030']
  };
  for (const l of wikiState.links) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:6px;margin:3px 0;flex-wrap:wrap;';
    const kind = document.createElement('code');
    kind.textContent = l.q.kind;
    kind.style.cssText = 'background:#2a2a2a;padding:1px 5px;border-radius:4px;font-size:.7rem;';
    row.appendChild(kind);
    const u = document.createElement('span');
    u.textContent = l.url.length > 60 ? l.url.slice(0, 57) + '…' : l.url;
    u.style.cssText = 'font-size:.72rem;color:var(--text-secondary);word-break:break-all;';
    row.appendChild(u);
    const [txt, col] = map[wikiState.verdicts[l.url]] || map.unknown;
    row.appendChild(wikiSpan(txt, col));
    container.appendChild(row);
  }
}

function wikiCrossLine(text, color) {
  const out = $('wikiCrossOut');
  if (!out) return;
  const d = document.createElement('div');
  d.textContent = text;
  d.style.cssText = 'margin:2px 0;' + (color ? 'color:' + color + ';' : '');
  out.appendChild(d);
}

function wikiRenderArticle(body) {
  const art = wikiState.article;
  body.innerHTML = '';

  const ah = document.createElement('div');
  ah.style.cssText = 'display:flex;gap:8px;align-items:flex-start;margin-bottom:6px;';
  if (art.thumb) {
    const im = document.createElement('img');
    im.src = safeHttpUrl(art.thumb) || '';
    im.style.cssText = 'width:48px;height:48px;object-fit:cover;border-radius:6px;';
    im.onerror = () => im.remove();
    ah.appendChild(im);
  }
  const info = document.createElement('div');
  const tl = document.createElement('a');
  tl.href = art.url; tl.target = '_blank'; tl.rel = 'noopener';
  tl.textContent = art.title;
  tl.style.cssText = 'color:var(--accent);font-weight:bold;';
  info.appendChild(tl);
  if (art.touched) {
    const d = document.createElement('div');
    d.textContent = 'Última edición: ' + wikiDate(art.touched);
    d.style.cssText = 'font-size:.7rem;color:var(--text-secondary);';
    info.appendChild(d);
  }
  ah.appendChild(info);
  body.appendChild(ah);

  if (art.extract) {
    const p = document.createElement('p');
    p.textContent = art.extract;
    p.style.cssText = 'margin:4px 0;color:var(--text-secondary);font-size:.75rem;';
    body.appendChild(p);
  }
  if (art.categories.length) {
    const c = document.createElement('div');
    c.textContent = 'Categorías: ' + art.categories.join(', ');
    c.style.cssText = 'font-size:.7rem;color:var(--text-secondary);margin-bottom:6px;';
    body.appendChild(c);
  }

  const lt = document.createElement('div');
  lt.textContent = 'Enlaces de YouTube en el artículo (' + wikiState.links.length + '):';
  lt.style.cssText = 'font-size:.75rem;color:var(--text-secondary);margin:6px 0 2px;';
  body.appendChild(lt);
  const linksBox = document.createElement('div');
  linksBox.id = 'wikiLinks';
  body.appendChild(linksBox);
  wikiRenderLinks(linksBox);

  const summary = document.createElement('div');
  summary.id = 'wikiVerifySummary';
  summary.style.cssText = 'font-size:.75rem;margin:6px 0;';
  body.appendChild(summary);

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;';
  function mkBtn(text, fn) {
    const b = document.createElement('button');
    b.textContent = text;
    b.style.cssText = 'padding:4px 10px;font-size:.72rem;width:auto;';
    b.addEventListener('click', fn);
    actions.appendChild(b);
    return b;
  }

  mkBtn('▶ Resolver todos', () => {
    if (busy || !wikiState.links.length) return;
    inputHandle.value = wikiState.links.map(l => l.url).join('\n');
    resolverCanal();
  });

  if (wikiState.data) {
    mkBtn('🔍 Verificar coincidencia', async e => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = 'Verificando…';
      try {
        const res = await wikiVerifyLinks(wikiState.links, wikiState.data);
        for (const r of res) wikiState.verdicts[r.url] = r.verdict;
        wikiRenderLinks($('wikiLinks'));
        const matches = res.filter(r => r.verdict === 'match').length;
        const others = res.filter(r => r.verdict === 'other').length;
        summary.textContent = matches
          ? '✅ ' + matches + ' enlace(s) apuntan a este canal.' + (others ? ' ⚠️ ' + others + ' apuntan a otro (¿handle cambiado?).' : '')
          : (others ? '⚠️ Ningún enlace coincide: ' + others + ' apuntan a otro canal.' : '❓ No se pudo confirmar coincidencia.');
        summary.style.color = matches ? 'var(--success)' : (others ? '#f0a030' : 'var(--text-secondary)');
      } catch (err) { summary.textContent = '⚠️ ' + err.message; }
      btn.disabled = false; btn.textContent = '🔍 Verificar coincidencia';
    });

    mkBtn('📋 Copiar wikitext', async e => {
      const ok = await copyText(wikiBuildChannelBlock(wikiState.data));
      e.currentTarget.textContent = ok ? '✓ Copiado' : '✗ Falló';
      setTimeout(() => { e.currentTarget.textContent = '📋 Copiar wikitext'; }, 1500);
    });
  }

  mkBtn('✏️ Editar en la wiki', () => window.open(art.editUrl, '_blank', 'noopener'));
  body.appendChild(actions);

  /* Cross-check: YouTube + sitios relacionados */
  const cross = document.createElement('details');
  cross.style.cssText = 'margin-top:8px;';
  const cs = document.createElement('summary');
  cs.textContent = '🌐 Otras fuentes (verificar)';
  cs.style.cssText = 'cursor:pointer;font-size:.75rem;color:var(--text-secondary);';
  cross.appendChild(cs);
  const cbox = document.createElement('div');
  cbox.style.cssText = 'margin-top:6px;display:flex;flex-wrap:wrap;gap:6px;';
  function cbtn(label, fn) {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'padding:3px 8px;font-size:.7rem;width:auto;';
    b.addEventListener('click', fn);
    cbox.appendChild(b);
  }
  if (wikiState.data) {
    cbtn('▶ YouTube actual', async e => {
      const b = e.currentTarget; b.disabled = true;
      wikiCrossLine('Consultando YouTube…', 'var(--text-secondary)');
      try {
        const r = await wikiCrossCheckYouTube(wikiState.data.id);
        wikiCrossLine('YT actual: @' + (r.handle || '?') + ' · ' + (r.name || '') + (r.subsText ? ' · ' + r.subsText : ''), 'var(--success)');
        let changed = 0;
        for (const l of wikiState.links) {
          if (l.q.kind === 'handle' && r.handle) {
            const v = norm(l.q.value) === norm(r.handle) ? 'match' : 'other';
            if (wikiState.verdicts[l.url] !== v) { wikiState.verdicts[l.url] = v; changed++; }
          }
        }
        if (changed) wikiRenderLinks($('wikiLinks'));
        if (r.name && norm(r.name) !== norm(wikiState.data.name)) wikiCrossLine('⚠️ Nombre distinto en YT: ' + r.name, '#f0a030');
      } catch (err) { wikiCrossLine('⚠️ YouTube: ' + err.message, 'var(--error)'); }
      b.disabled = false;
    });
  }
  for (const s of CROSS_SITES) {
    cbtn('🔗 ' + s.label, async e => {
      const b = e.currentTarget; b.disabled = true;
      wikiCrossLine('Consultando ' + s.label + '…', 'var(--text-secondary)');
      try {
        const handles = wikiState.links.filter(l => l.q.kind === 'handle').map(l => l.q.value);
        const r = await wikiCrossCheckSite(s.url, wikiState.data || { id: '', name: '' }, handles);
        wikiCrossLine(s.label + ': ' + (r.found.length ? '✓ menciona ' + r.found.join(', ') : '— sin menciones'),
          r.found.length ? 'var(--success)' : 'var(--text-secondary)');
      } catch (err) { wikiCrossLine('⚠️ ' + s.label + ': ' + err.message, 'var(--error)'); }
      b.disabled = false;
    });
  }
  const cout = document.createElement('div');
  cout.id = 'wikiCrossOut';
  cout.style.cssText = 'margin-top:6px;font-size:.72rem;';
  cross.append(cbox, cout);
  body.appendChild(cross);
}

/* ---------- Botón 📖 Wiki en la fila de resultado (de B) ---------- */
function attachWikiButton(data, rawInput) {
  let btn = $('btnWiki');
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'btnWiki';
    btn.textContent = '📖 Wiki';
    btn.style.cssText = 'padding:4px 10px;font-size:.8rem;width:auto;margin-left:4px;';
    const ref = $('btnRss') || $('btnExportar');
    if (ref) ref.insertAdjacentElement('afterend', btn);
    else resultado.appendChild(btn);
  }
  btn.onclick = () => renderWikiPanel(data, rawInput);
}