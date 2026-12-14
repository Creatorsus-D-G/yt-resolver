'use strict';

/* ================= CONFIG ================= */
const CFG = {
  REQ_TIMEOUT: 6000,
  LIST_TIMEOUT: 6000,
  DL_TIMEOUT: 15000,
  PROXY_TIMEOUT: 9000,
  CACHE_TTL: 6 * 60 * 60 * 1000,
  RESULT_TTL: 10 * 60 * 1000,
  MAX_ATTEMPTS: 8,
  WAVE_SIZE: 3
};

const FALLBACK = {
  piped: [
    'https://pipedapi.kavin.rocks',
    'https://pipedapi.adminforge.de',
    'https://api.piped.private.coffee',
    'https://pipedapi.leptons.xyz',
    'https://pipedapi.drgns.space',
    'https://pipedapi.ducks.party',
    'https://pipedapi.reallyaweso.me',
    'https://pipedapi.darkness.services',
    'https://api.piped.yt',
    'https://pipedapi.owo.si'
  ],
  invidious: ['https://yt.chocolatemoo53.com']
};

const CORS_PROXIES = [
  u => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u),
  u => 'https://corsproxy.io/?url=' + encodeURIComponent(u),
  u => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u)
];

const RE_ID = [
  /"externalId":"(UC[A-Za-z0-9_-]{22})"/,
  /rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})"/,
  /"channelId":"(UC[A-Za-z0-9_-]{22})"/
];
const RE_VIDEOS = [
  /"videoCountText":"([^"]+)"/,
  /"videoCountText":\{"runs":\[\{"text":"([^"]+)"/,
  /"videosCountText":\{"runs":\[\{"text":"([^"]+)"/
];
const RE_DESC = [
  /"description":"((?:[^"\\]|\\.)*)"/,
  /property="og:description" content="([^"]*)"/
];

/* ================= DOM ================= */
const inputHandle = document.getElementById('inputHandle');
const btnConvertir = document.getElementById('btnConvertir');
const resultado = document.getElementById('resultado');
const mediaContainer = document.getElementById('mediaContainer');
const avatarImg = document.getElementById('avatarImg');
const bannerImg = document.getElementById('bannerImg');
const btnDownloadAvatar = document.getElementById('btnDownloadAvatar');
const btnDownloadBanner = document.getElementById('btnDownloadBanner');

/* ================= ESTADO ================= */
let currentName = 'canal';
let currentAvatar = null;
let currentBanner = null;
let busy = false;
let listsInflight = null;
let extraShownId = null;
let vidCountCtrl = null;
const resultCache = new Map();

btnConvertir.addEventListener('click', resolverCanal);
inputHandle.addEventListener('keydown', e => { if (e.key === 'Enter' && !busy) resolverCanal(); });
avatarImg.addEventListener('error', () => { avatarImg.closest('.media-card').classList.add('oculto'); syncMedia(); });
bannerImg.addEventListener('error', () => { bannerImg.closest('.media-card').classList.add('oculto'); syncMedia(); });

function syncMedia() {
  const cards = mediaContainer.querySelectorAll('.media-card');
  if ([...cards].every(c => c.classList.contains('oculto'))) mediaContainer.classList.add('oculto');
}

/* ================= UTILS ================= */
function fetchT(url, ms, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  if (opts.signal) {
    if (opts.signal.aborted) ctrl.abort();
    else opts.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
  }
  return fetch(url, Object.assign({}, opts, { signal: ctrl.signal }))
    .finally(() => clearTimeout(t));
}

async function fetchJSON(url, ms, sig) {
  const r = await fetchT(url, ms, { headers: { 'Accept': 'application/json' }, signal: sig });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function unesc(s) {
  return s ? String(s)
    .replace(/\\u0026/g, '&').replace(/&amp;/g, '&')
    .replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\//g, '/') : '';
}

function sanitizeFilename(s) {
  return (s || 'canal').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\- ]/g, '').trim()
    .replace(/\s+/g, '_').slice(0, 40) || 'canal';
}

function host(base) { try { return new URL(base).host; } catch { return base; } }

function normalizeImg(u, base) {
  if (!u) return null;
  if (u.startsWith('//')) return 'https:' + u;
  if (u.startsWith('/')) return base + u;
  if (u.startsWith('http')) return u;
  return base + '/' + u;
}

function bestThumb(arr) {
  if (!Array.isArray(arr) || !arr.length) return null;
  let best = arr[0];
  for (const t of arr) if ((t.width || 0) > (best.width || 0)) best = t;
  return best.url || null;
}

function upgrade(u, kind) {
  if (!u) return null;
  return kind === 'avatar' ? u.replace(/=s\d+/, '=s0') : u.replace(/=w\d+/, '=w2560');
}

function norm(s) {
  return (s || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[\s._-]/g, '');
}

function pickChannel(items, handle, nameFn) {
  if (!Array.isArray(items) || !items.length) return null;
  const h = norm(handle);
  return items.find(it => norm(it.handle) === h || norm(nameFn(it)) === h) || items[0];
}

function fmtSubs(n) {
  if (typeof n !== 'number' || n < 0) return '';
  return ' • ' + new Intl.NumberFormat('es').format(n) + ' suscriptores';
}

function matchFirst(s, res) {
  for (const re of res) { const m = s.match(re); if (m) return m; }
  return null;
}

function cleanVideoCount(s) {
  return s ? s.replace(/\s*videos?$/i, '').trim() : null;
}

/* ================= PARSER ================= */
function parseInput(raw) {
  const s = (raw || '').trim();
  if (!s) return null;
  if (/^UC[A-Za-z0-9_-]{22}$/.test(s)) return { kind: 'id', value: s };
  let m;
  if ((m = s.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/i))) return { kind: 'id', value: m[1] };
  if ((m = s.match(/(?:youtube\.com\/|^)@([A-Za-z0-9._-]+)/))) return { kind: 'handle', value: m[1] };
  if ((m = s.match(/youtube\.com\/user\/([A-Za-z0-9._-]+)/i))) return { kind: 'user', value: m[1] };
  if ((m = s.match(/youtube\.com\/c\/([A-Za-z0-9._-]+)/i))) return { kind: 'c', value: m[1] };
  if (/^@?[A-Za-z0-9._-]+$/.test(s)) return { kind: 'handle', value: s.replace(/^@/, '') };
  return null;
}

/* ================= INSTANCIAS ================= */
async function fetchInvidiousList() {
  const data = await fetchJSON('https://api.invidious.io/instances.json', CFG.LIST_TIMEOUT);
  if (!Array.isArray(data)) return [];
  return data
    .filter(([, i]) => i && i.type === 'https' && i.api === true && i.cors === true &&
      i.uri && i.monitor && i.monitor.down === false)
    .sort((a, b) => (b[1].monitor.uptime || 0) - (a[1].monitor.uptime || 0))
    .map(([, i]) => i.uri.replace(/\/$/, ''));
}

async function fetchPipedList() {
  const data = await fetchJSON('https://piped-instances.kavin.rocks/', CFG.LIST_TIMEOUT);
  if (!Array.isArray(data)) return [];
  return data.map(i => i && i.api_url)
    .filter(u => typeof u === 'string' && u.startsWith('https'))
    .map(u => u.replace(/\/$/, ''));
}

function dedupe(arr) { return [...new Set(arr)]; }

function loadInstances() {
  try {
    const c = JSON.parse(localStorage.getItem('ytr_cache_v1'));
    if (c && Date.now() - c.ts < CFG.CACHE_TTL &&
        Array.isArray(c.piped) && Array.isArray(c.inv) &&
        (c.piped.length || c.inv.length)) {
      return Promise.resolve(c);
    }
  } catch {}
  if (listsInflight) return listsInflight;
  listsInflight = Promise.all([
    fetchPipedList().catch(() => []),
    fetchInvidiousList().catch(() => [])
  ]).then(([piped, inv]) => {
    const out = {
      ts: Date.now(),
      piped: dedupe([...piped, ...FALLBACK.piped]),
      inv: dedupe([...inv, ...FALLBACK.invidious])
    };
    try { localStorage.setItem('ytr_cache_v1', JSON.stringify(out)); } catch {}
    return out;
  }).finally(() => { listsInflight = null; });
  return listsInflight;
}

function getLastGood() { try { return JSON.parse(localStorage.getItem('ytr_lastgood_v1')); } catch { return null; } }
function setLastGood(b, base) { try { localStorage.setItem('ytr_lastgood_v1', JSON.stringify({ backend: b, base })); } catch {} }

function buildAttempts(lists) {
  const out = [];
  const lg = getLastGood();
  if (lg && lg.base) out.push(lg);
  const piped = lists.piped.map(b => ({ backend: 'piped', base: b }));
  const inv = lists.inv.map(b => ({ backend: 'invidious', base: b }));
  let i = 0, j = 0;
  while (out.length < CFG.MAX_ATTEMPTS && (i < piped.length || j < inv.length)) {
    if (i < piped.length) out.push(piped[i++]);
    if (out.length >= CFG.MAX_ATTEMPTS) break;
    if (j < inv.length) out.push(inv[j++]);
  }
  const seen = new Set();
  return out.filter(a => {
    const k = a.backend + a.base;
    if (seen.has(k)) return false;
    seen.add(k); return true;
  }).slice(0, CFG.MAX_ATTEMPTS);
}

/* ================= RESOLVERS ================= */
async function resolvePiped(base, q, sig) {
  let ch;
  if (q.kind === 'id') {
    ch = await fetchJSON(`${base}/channel/${q.value}`, CFG.REQ_TIMEOUT, sig);
  } else if (q.kind === 'user' || q.kind === 'c') {
    ch = await fetchJSON(`${base}/${q.kind}/${encodeURIComponent(q.value)}`, CFG.REQ_TIMEOUT, sig);
  } else {
    const s = await fetchJSON(`${base}/search?q=${encodeURIComponent('@' + q.value)}&filter=channels`, CFG.REQ_TIMEOUT, sig);
    const item = pickChannel(s.items, q.value, it => it.name);
    if (!item) throw new Error('Sin resultados');
    const m = (item.url || '').match(/channel\/(UC[A-Za-z0-9_-]{22})/);
    if (!m) throw new Error('Resultado sin ID');
    ch = await fetchJSON(`${base}/channel/${m[1]}`, CFG.REQ_TIMEOUT, sig);
  }
  if (!ch || !ch.id || !/^UC/.test(ch.id)) throw new Error('Respuesta inválida');
  return {
    id: ch.id,
    name: ch.name || 'Canal',
    avatar: upgrade(ch.avatarUrl, 'avatar'),
    banner: upgrade(ch.bannerUrl, 'banner'),
    subs: typeof ch.subscriberCount === 'number' ? ch.subscriberCount : null,
    description: ch.description || '',
    videos: typeof ch.videoCount === 'number' ? ch.videoCount : null
  };
}

async function resolveInvidious(base, q, sig) {
  let ch = null;
  if (q.kind === 'id') {
    ch = await fetchJSON(`${base}/api/v1/channels/${q.value}`, CFG.REQ_TIMEOUT, sig);
  } else {
    if (q.kind === 'handle') {
      try { ch = await fetchJSON(`${base}/api/v1/channels/${encodeURIComponent('@' + q.value)}`, CFG.REQ_TIMEOUT, sig); }
      catch { ch = null; }
    }
    if (!ch || !ch.authorId) {
      const query = q.kind === 'handle' ? '@' + q.value : q.value;
      const s = await fetchJSON(`${base}/api/v1/search?q=${encodeURIComponent(query)}&type=channel`, CFG.REQ_TIMEOUT, sig);
      const items = Array.isArray(s) ? s : (s.items || []);
      const item = pickChannel(items, q.value, it => it.author);
      if (!item || !item.authorId) throw new Error('Sin resultados');
      ch = await fetchJSON(`${base}/api/v1/channels/${item.authorId}`, CFG.REQ_TIMEOUT, sig);
    }
  }
  if (!ch || !ch.authorId) throw new Error('Respuesta inválida');
  return {
    id: ch.authorId,
    name: ch.author || 'Canal',
    avatar: upgrade(normalizeImg(bestThumb(ch.authorThumbnails), base), 'avatar'),
    banner: upgrade(normalizeImg(bestThumb(ch.authorBanners), base), 'banner'),
    subs: typeof ch.subCount === 'number' ? ch.subCount : null,
    description: ch.description || '',
    videos: typeof ch.videoCount === 'number' ? ch.videoCount : null
  };
}

async function resolveYouTube(q) {
  const path = q.kind === 'id' ? '/channel/' + q.value
    : q.kind === 'user' ? '/user/' + q.value
    : q.kind === 'c' ? '/c/' + q.value
    : '/@' + q.value;
  const target = 'https://www.youtube.com' + path + '?hl=en';
  let lastErr = 'sin respuesta';
  for (const proxy of CORS_PROXIES) {
    try {
      const r = await fetchT(proxy(target), CFG.PROXY_TIMEOUT);
      if (!r.ok) { lastErr = 'HTTP ' + r.status; continue; }
      const html = await r.text();
      if (html.includes('consent.youtube.com')) { lastErr = 'página de consentimiento'; continue; }
      const idm = matchFirst(html, RE_ID);
      if (!idm) { lastErr = 'ID no encontrado'; continue; }
      const avm = html.match(/"avatar":\{"thumbnails":\[\{"url":"([^"]+)"/) || html.match(/property="og:image" content="([^"]+)"/);
      const bnm = html.match(/"banner":\{"thumbnails":\[\{"url":"([^"]+)"/);
      const nmm = html.match(/property="og:title" content="([^"]+)"/);
      const dscm = matchFirst(html, RE_DESC);
      const vcm = matchFirst(html, RE_VIDEOS);
      return {
        id: idm[1],
        name: nmm ? unesc(nmm[1]) : 'Canal',
        avatar: upgrade(unesc(avm && avm[1]), 'avatar'),
        banner: upgrade(unesc(bnm && bnm[1]), 'banner'),
        subs: null,
        description: dscm ? unesc(dscm[1]) : '',
        videos: vcm ? cleanVideoCount(vcm[1]) : null
      };
    } catch (e) { lastErr = e.name === 'AbortError' ? 'Timeout' : e.message; }
  }
  throw new Error('YouTube directo: ' + lastErr);
}

// El conteo de vídeos no lo exponen las APIs: se extrae de /about
async function fetchVideoCount(id, sig) {
  const target = 'https://www.youtube.com/channel/' + id + '/about?hl=en';
  for (const proxy of CORS_PROXIES) {
    if (sig && sig.aborted) return null;
    try {
      const r = await fetchT(proxy(target), CFG.PROXY_TIMEOUT, { signal: sig });
      if (!r.ok) continue;
      const html = await r.text();
      if (html.includes('consent.youtube.com')) continue;
      const m = matchFirst(html, RE_VIDEOS);
      if (m) return cleanVideoCount(m[1]);
    } catch {}
  }
  return null;
}

/* ================= RACING POR TANDAS ================= */
function raceWave(wave, q, errors) {
  return new Promise((resolve, reject) => {
    if (!wave.length) { reject(new Error('tanda vacía')); return; }
    const ctrl = new AbortController();
    let pending = wave.length, won = false;
    for (const a of wave) {
      const run = a.backend === 'piped' ? resolvePiped : resolveInvidious;
      run(a.base, q, ctrl.signal).then(
        data => {
          if (!won) { won = true; ctrl.abort(); resolve({ data, used: a }); }
        },
        e => {
          if (won) return;
          errors.push(`${host(a.base)} (${a.backend}): ${e.name === 'AbortError' ? 'Timeout' : e.message}`);
          if (--pending === 0) reject(new Error('tanda agotada'));
        }
      );
    }
  });
}

/* ================= PRINCIPAL ================= */
async function resolverCanal() {
  if (busy) return;
  const q = parseInput(inputHandle.value);
  if (!q) { mostrarEstado('Entrada no válida. Usa @handle, un link de YouTube o un ID UC…', 'error'); return; }

  const key = q.kind + ':' + q.value.toLowerCase();
  const hit = resultCache.get(key);
  if (hit && Date.now() - hit.ts < CFG.RESULT_TTL) {
    renderResult(hit.data, hit.used, true);
    return;
  }

  busy = true;
  btnConvertir.disabled = true;
  mediaContainer.classList.add('oculto');
  if (vidCountCtrl) vidCountCtrl.abort();
  const ex = document.getElementById('extraInfo'); if (ex) ex.remove();
  mostrarEstado('Cargando instancias…', '');
  const errors = [];

  try {
    const lists = await loadInstances();
    const attempts = buildAttempts(lists);
    let data = null, used = null;

    for (let i = 0; i < attempts.length; i += CFG.WAVE_SIZE) {
      const wave = attempts.slice(i, i + CFG.WAVE_SIZE);
      mostrarEstado(`Tanda ${Math.floor(i / CFG.WAVE_SIZE) + 1}: ${wave.map(a => escapeHTML(host(a.base))).join(', ')}…`, '');
      try {
        const r = await raceWave(wave, q, errors);
        data = r.data; used = r.used;
        break;
      } catch {}
    }

    if (!data) {
      mostrarEstado('Instancias agotadas. Probando YouTube directo…', '');
      try { data = await resolveYouTube(q); used = { backend: 'youtube', base: 'https://www.youtube.com' }; }
      catch (e) { errors.push(e.message); }
    }

    if (!data) { renderError(errors); return; }
    if (used.backend !== 'youtube') setLastGood(used.backend, used.base);
    resultCache.set(key, { ts: Date.now(), data, used });
    renderResult(data, used, false);
  } finally {
    busy = false;
    btnConvertir.disabled = false;
  }
}

/* ================= RENDER ================= */
function renderResult(data, used, fromCache) {
  const link = 'https://www.youtube.com/channel/' + data.id;
  currentName = sanitizeFilename(data.name);
  currentAvatar = data.avatar;
  currentBanner = data.banner;

  const via = fromCache ? 'caché' : host(used.base);
  resultado.innerHTML =
    `<strong>${escapeHTML(data.name)}</strong>${fmtSubs(data.subs)} ` +
    `<span style="font-size:.75rem;color:var(--text-secondary)">vía ${escapeHTML(via)}</span><br>` +
    `<a href="${link}" target="_blank" rel="noopener" style="color:inherit;">${link}</a> ` +
    `<button id="btnCopiar" style="padding:4px 10px;font-size:.8rem;width:auto;">Copiar</button>`;
  resultado.className = 'resultado exito';
  resultado.classList.remove('oculto');

  const btnCopiar = document.getElementById('btnCopiar');
  btnCopiar.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(link); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = link; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
    }
    btnCopiar.textContent = '✓ Copiado';
    setTimeout(() => { btnCopiar.textContent = 'Copiar'; }, 1500);
  });

  const avatarCard = avatarImg.closest('.media-card');
  const bannerCard = bannerImg.closest('.media-card');

  if (currentAvatar) {
    avatarImg.style.display = ''; avatarImg.src = currentAvatar;
    avatarCard.classList.remove('oculto'); btnDownloadAvatar.disabled = false;
  } else { avatarCard.classList.add('oculto'); btnDownloadAvatar.disabled = true; }

  if (currentBanner) {
    bannerImg.style.display = ''; bannerImg.src = currentBanner;
    bannerCard.classList.remove('oculto'); btnDownloadBanner.disabled = false;
  } else { bannerCard.classList.add('oculto'); btnDownloadBanner.disabled = true; }

  if (currentAvatar || currentBanner) mediaContainer.classList.remove('oculto');

  renderExtra(data);
}

function renderExtra(data) {
  extraShownId = data.id;
  let box = document.getElementById('extraInfo');
  if (!box) {
    box = document.createElement('div');
    box.id = 'extraInfo';
    box.style.marginTop = '12px';
    resultado.insertAdjacentElement('afterend', box);
  }

  const vids = data.videos == null ? 'buscando…'
    : (typeof data.videos === 'number' ? new Intl.NumberFormat('es').format(data.videos) : data.videos);
  const desc = (data.description || '').trim();

  box.innerHTML =
    `<div style="font-size:.9rem;margin-bottom:8px;">🎬 Vídeos: <strong id="vidCount">${escapeHTML(String(vids))}</strong></div>` +
    (desc
      ? `<details style="font-size:.85rem;"><summary style="cursor:pointer;color:var(--accent);">Descripción del canal</summary>` +
        `<p style="white-space:pre-wrap;margin-top:8px;color:var(--text-secondary);max-height:220px;overflow:auto;">${escapeHTML(desc)}</p></details>`
      : `<div style="font-size:.8rem;color:var(--text-secondary);">Este canal no tiene descripción.</div>`);

  if (data.videos == null) {
    if (vidCountCtrl) vidCountCtrl.abort();
    vidCountCtrl = new AbortController();
    fetchVideoCount(data.id, vidCountCtrl.signal).then(v => {
      if (extraShownId !== data.id) return;
      const el = document.getElementById('vidCount');
      if (v != null) {
        data.videos = v; // misma referencia que va al caché
        if (el) el.textContent = v;
      } else if (el) el.textContent = 'no disponible';
    });
  }
}

function renderError(errors) {
  mostrarEstado(
    `<strong>No se pudo resolver el canal.</strong><br>` +
    `• Verifica que el @handle exista.<br>• Puede ser tu red o las instancias.` +
    `<details style="margin-top:8px"><summary>Detalles (${errors.length})</summary>` +
    `<pre style="white-space:pre-wrap;font-size:.8rem">${errors.map(escapeHTML).join('\n')}</pre></details>`,
    'error'
  );
}

function mostrarEstado(msg, tipo) {
  resultado.innerHTML = msg;
  resultado.className = 'resultado' + (tipo ? ' ' + tipo : '');
  resultado.classList.remove('oculto');
}

/* ================= DESCARGAS ================= */
function originalImageUrl(u) {
  try {
    const d = decodeURIComponent(u);
    let m = d.match(/(yt3\.(?:googleusercontent|ggpht)\.com\/[^\s"']+)/);
    if (m) return 'https://' + m[1];
    m = d.match(/\/ggpht\/(.+)$/);
    if (m) return 'https://yt3.ggpht.com/' + m[1];
  } catch {}
  return null;
}

async function descargarImagen(url, baseName, btn) {
  if (!url) return;
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = 'Descargando…';

  const candidates = [url];
  const orig = originalImageUrl(url);
  if (orig) candidates.push(orig);
  for (const p of CORS_PROXIES) candidates.push(p(url));

  let blob = null;
  for (const c of candidates) {
    try {
      const r = await fetchT(c, CFG.DL_TIMEOUT);
      if (!r.ok) continue;
      const b = await r.blob();
      if (b.size > 0) { blob = b; break; }
    } catch {}
  }

  if (blob) {
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[blob.type] || 'jpg';
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u; a.download = `${baseName}.${ext}`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 15000); // revoke diferido: Android cancela la descarga si es inmediato
  } else {
    window.open(url, '_blank');
    alert('No se pudo descargar automáticamente. Se abrió la imagen: mantén pulsado para guardarla.');
  }
  btn.disabled = false; btn.textContent = old;
}

btnDownloadAvatar.addEventListener('click', e => descargarImagen(currentAvatar, currentName + '_avatar', e.currentTarget));
btnDownloadBanner.addEventListener('click', e => descargarImagen(currentBanner, currentName + '_banner', e.currentTarget));

/* ================= PRECARGA ================= */
loadInstances().catch(() => {});