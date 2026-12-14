'use strict';

/* ================= CONFIG ================= */
const CFG = {
  REQ_TIMEOUT: 6000,
  LIST_TIMEOUT: 6000,
  DL_TIMEOUT: 15000,
  PROXY_TIMEOUT: 9000,
  VC_TIMEOUT: 12000,
  CACHE_TTL: 6 * 60 * 60 * 1000,
  RESULT_TTL: 10 * 60 * 1000,
  HIST_SIZE: 10,
  MAX_ATTEMPTS: 8,
  WAVE_SIZE: 3,
  PARALLEL_MULTI: 4,
  RESULT_CACHE_MAX: 60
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

const RE_UC = /^UC[A-Za-z0-9_-]{22}$/;
const RE_ID = [
  /"externalId":"(UC[A-Za-z0-9_-]{22})"/,
  /rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})"/,
  /"channelId":"(UC[A-Za-z0-9_-]{22})"/
];
const RE_VIDEOS = [
  /"videoCountText":"([^"]+)"/,
  /"videoCountText":\{"runs":\[\{"text":"([^"]+)"/,
  /"videosCountText":\{"runs":\[\{"text":"([^"]+)"/,
  /"content":"([\d.,]+[KMB]?) videos?"/,
  /"([\d.,]+[KMB]?) videos?"/
];
const RE_DESC = [
  /"description":"((?:[^"\\]|\\.)*)"/,
  /property="og:description" content="([^"]*)"/
];
const RE_BLOCK = /consent\.youtube|Before you continue|unusual traffic|captcha/i;

/* ================= DOM ================= */
const $ = id => document.getElementById(id);
const inputHandle = $('inputHandle');
const btnConvertir = $('btnConvertir');
const resultado = $('resultado');
const mediaContainer = $('mediaContainer');
const avatarImg = $('avatarImg');
const bannerImg = $('bannerImg');
const btnDownloadAvatar = $('btnDownloadAvatar');
const btnDownloadBanner = $('btnDownloadBanner');

const btnRefresh = document.createElement('button');
btnRefresh.textContent = '↻';
btnRefresh.title = 'Refrescar lista de instancias';
btnRefresh.style.cssText = 'padding:4px 10px;font-size:.8rem;width:auto;';
btnConvertir.insertAdjacentElement('afterend', btnRefresh);

/* ================= ESTADO ================= */
let currentName = 'canal';
let currentAvatar = null;
let currentBanner = null;
let busy = false;
let listsInflight = null;
let extraShownId = null;
let vidCountCtrl = null;
let totalSearches = 0;
let searchHistory = [];
const resultCache = new Map();
const inflightResults = new Map();

/* ================= HISTORIAL ================= */
function loadHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem('ytr_history_v1'));
    if (Array.isArray(raw)) {
      searchHistory = raw.filter(h => h && typeof h.id === 'string' && RE_UC.test(h.id) &&
        typeof h.name === 'string').slice(0, CFG.HIST_SIZE);
    }
  } catch {}
}
function saveHistory() {
  try { localStorage.setItem('ytr_history_v1', JSON.stringify(searchHistory)); } catch {}
}
function addToHistory(data) {
  searchHistory = [
    { id: data.id, name: data.name, subs: data.subs, avatar: safeHttpUrl(data.avatar), ts: Date.now() },
    ...searchHistory.filter(h => h.id !== data.id)
  ].slice(0, CFG.HIST_SIZE);
  saveHistory();
}
loadHistory();

btnConvertir.addEventListener('click', resolverCanal);
btnRefresh.addEventListener('click', () => {
  loadInstances(true);
  mostrarEstado('Lista de instancias recargada ✓', 'exito');
  setTimeout(() => { if (!busy) mostrarEstado('', ''); }, 1500);
});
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
  return String(s).replace(/[&<>"'`\x00-\x1f\x7f]/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;'
  }[c]) || ('&#' + c.charCodeAt(0) + ';'));
}

function unesc(s) {
  return s ? String(s)
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&')
    .replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\//g, '/') : '';
}

function safeHttpUrl(u) {
  if (typeof u !== 'string' || !u) return null;
  try {
    const p = new URL(u);
    return (p.protocol === 'https:' || p.protocol === 'http:') ? u : null;
  } catch { return null; }
}

function sanitizeFilename(s) {
  return (s || 'canal').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\- ]/g, '').trim()
    .replace(/\s+/g, '_').slice(0, 40) || 'canal';
}

function host(base) { try { return new URL(base).host; } catch { return base; } }

function normalizeImg(u, base) {
  if (typeof u !== 'string' || !u || u.startsWith('data:')) return null;
  if (u.startsWith('//')) return 'https:' + u;
  if (u.startsWith('/')) return base + u;
  if (/^https?:\/\//i.test(u)) return u;
  return base + '/' + u;
}

function bestThumb(arr) {
  if (!Array.isArray(arr) || !arr.length) return null;
  let best = arr[0];
  for (const t of arr) if ((t.width || 0) > (best.width || 0)) best = t;
  return best.url || null;
}

function upgrade(u, kind) {
  if (typeof u !== 'string' || !u) return null;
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

function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es', { year: 'numeric', month: 'short', day: 'numeric' });
}

function cacheSet(k, v) {
  resultCache.set(k, v);
  if (resultCache.size > CFG.RESULT_CACHE_MAX) resultCache.delete(resultCache.keys().next().value);
}

/* ================= PARSER ================= */
function splitInputs(raw) {
  return (raw || '').split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
}

function parseInput(raw) {
  let s = (raw || '').trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\//i, '').replace(/^(?:www\.|m\.)/i, '');
  s = s.replace(/^youtu\.be\/([A-Za-z0-9_-]{11})/, 'youtube.com/watch?v=$1');

  if (RE_UC.test(s)) return { kind: 'id', value: s };
  let m;
  if ((m = s.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/i))) return { kind: 'id', value: m[1] };
  if ((m = s.match(/youtube\.com\/@([A-Za-z0-9._-]+)/i))) return { kind: 'handle', value: m[1] };
  if ((m = s.match(/youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/i))) return { kind: 'video', value: m[1] };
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

function loadInstances(force = false) {
  if (!force) {
    try {
      const c = JSON.parse(localStorage.getItem('ytr_cache_v1'));
      if (c && typeof c.ts === 'number' && Date.now() - c.ts < CFG.CACHE_TTL &&
          Array.isArray(c.piped) && Array.isArray(c.inv) &&
          (c.piped.length || c.inv.length)) {
        return Promise.resolve(c);
      }
    } catch {}
  } else {
    try { localStorage.removeItem('ytr_cache_v1'); } catch {}
  }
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

function getLastGood() {
  try {
    const g = JSON.parse(localStorage.getItem('ytr_lastgood_v1'));
    if (g && (g.backend === 'piped' || g.backend === 'invidious') &&
        typeof g.base === 'string' && g.base.startsWith('https://')) return g;
  } catch {}
  return null;
}
function setLastGood(b, base) { try { localStorage.setItem('ytr_lastgood_v1', JSON.stringify({ backend: b, base })); } catch {} }

function buildAttempts(lists) {
  const out = [];
  const lg = getLastGood();
  if (lg) out.push(lg);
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
  if (!ch || typeof ch.id !== 'string' || !RE_UC.test(ch.id)) throw new Error('Respuesta inválida');
  return {
    id: ch.id,
    name: ch.name || 'Canal',
    avatar: upgrade(ch.avatarUrl, 'avatar'),
    banner: upgrade(ch.bannerUrl, 'banner'),
    subs: typeof ch.subscriberCount === 'number' ? ch.subscriberCount : null,
    description: typeof ch.description === 'string' ? ch.description : '',
    videos: typeof ch.videoCount === 'number' ? ch.videoCount : null,
    verified: !!ch.verified,
    joined: null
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
  if (!ch || typeof ch.authorId !== 'string' || !RE_UC.test(ch.authorId)) throw new Error('Respuesta inválida');
  return {
    id: ch.authorId,
    name: ch.author || 'Canal',
    avatar: upgrade(normalizeImg(bestThumb(ch.authorThumbnails), base), 'avatar'),
    banner: upgrade(normalizeImg(bestThumb(ch.authorBanners), base), 'banner'),
    subs: typeof ch.subCount === 'number' ? ch.subCount : null,
    description: typeof ch.description === 'string' ? ch.description : '',
    videos: typeof ch.videoCount === 'number' ? ch.videoCount : null,
    verified: !!ch.authorVerified,
    joined: typeof ch.joined === 'number' ? ch.joined : null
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
      if (RE_BLOCK.test(html.slice(0, 20000))) { lastErr = 'bloqueo/consentimiento'; continue; }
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
        videos: vcm ? cleanVideoCount(vcm[1]) : null,
        verified: html.includes('ownerBadges') && html.includes('Verified'),
        joined: null
      };
    } catch (e) { lastErr = e.name === 'AbortError' ? 'Timeout' : e.message; }
  }
  throw new Error('YouTube directo: ' + lastErr);
}

async function resolveVideoToChannel(q, lists) {
  // Vía rápida: endpoints de vídeo de las instancias
  const attempts = buildAttempts(lists).slice(0, 4);
  for (const a of attempts) {
    try {
      let cid = null;
      if (a.backend === 'piped') {
        const v = await fetchJSON(`${a.base}/streams/${q.value}`, CFG.REQ_TIMEOUT);
        cid = (v && v.channelId) ||
          (v && typeof v.uploaderUrl === 'string' && (v.uploaderUrl.match(/channel\/(UC[A-Za-z0-9_-]{22})/) || [])[1]);
      } else {
        const v = await fetchJSON(`${a.base}/api/v1/videos/${q.value}`, CFG.REQ_TIMEOUT);
        cid = v && v.authorId;
      }
      if (typeof cid === 'string' && RE_UC.test(cid)) {
        return resolveSingle({ kind: 'id', value: cid }, lists);
      }
    } catch {}
  }
  // Fallback: página del vídeo vía proxy (URL corregida: &hl=en)
  const target = 'https://www.youtube.com/watch?v=' + q.value + '&hl=en';
  for (const proxy of CORS_PROXIES) {
    try {
      const r = await fetchT(proxy(target), CFG.PROXY_TIMEOUT);
      if (!r.ok) continue;
      const html = await r.text();
      if (RE_BLOCK.test(html.slice(0, 20000))) continue;
      const m = matchFirst(html, RE_ID);
      if (m) return resolveSingle({ kind: 'id', value: m[1] }, lists);
    } catch {}
  }
  throw new Error('No se pudo extraer el canal del vídeo');
}

async function fetchVideoCount(id, sig) {
  const targets = [
    ['principal', 'https://www.youtube.com/channel/' + id + '?hl=en'],
    ['videos', 'https://www.youtube.com/channel/' + id + '/videos?hl=en'],
    ['about', 'https://www.youtube.com/channel/' + id + '/about?hl=en']
  ];
  const diag = [];
  for (const [label, target] of targets) {
    for (const proxy of CORS_PROXIES) {
      if (sig && sig.aborted) return { value: null, diag };
      const ph = host(proxy(target));
      try {
        const r = await fetchT(proxy(target), CFG.VC_TIMEOUT, { signal: sig });
        if (!r.ok) { diag.push(`${ph} → ${label}: HTTP ${r.status}`); continue; }
        const html = await r.text();
        if (RE_BLOCK.test(html.slice(0, 20000))) { diag.push(`${ph} → ${label}: bloqueo/consentimiento`); continue; }
        const m = matchFirst(html, RE_VIDEOS);
        if (m) return { value: cleanVideoCount(m[1]), diag };
        diag.push(`${ph} → ${label}: HTML sin patrón (${Math.round(html.length / 1024)} KB)`);
        if (html.includes('ytInitialData')) break;
      } catch (e) {
        if (sig && sig.aborted) return { value: null, diag };
        diag.push(`${ph} → ${label}: ${e.name === 'AbortError' ? 'Timeout' : e.message}`);
      }
    }
  }
  return { value: null, diag };
}

/* ================= RESOLUCIÓN UNIFICADA ================= */
async function resolveSingle(q, lists) {
  // Los IDs UC son case-sensitive: no lowercasing ahí
  const key = q.kind + ':' + (q.kind === 'id' ? q.value : q.value.toLowerCase());

  const hit = resultCache.get(key);
  if (hit && Date.now() - hit.ts < CFG.RESULT_TTL) {
    return { data: hit.data, used: hit.used, fromCache: true };
  }

  const inflight = inflightResults.get(key);
  if (inflight) return inflight;

  const attempt = (async () => {
    const attempts = buildAttempts(lists);
    const errors = [];
    let data = null, used = null;

    for (let i = 0; i < attempts.length; i += CFG.WAVE_SIZE) {
      try {
        const r = await raceWave(attempts.slice(i, i + CFG.WAVE_SIZE), q, errors);
        data = r.data; used = r.used;
        break;
      } catch {}
    }

    if (!data) {
      try { data = await resolveYouTube(q); used = { backend: 'youtube', base: 'https://www.youtube.com' }; }
      catch (e) { errors.push(e.message); }
    }

    if (!data) throw new Error(errors.slice(0, 6).join(' | ') || 'sin respuesta');
    if (used.backend !== 'youtube') setLastGood(used.backend, used.base);
    cacheSet(key, { ts: Date.now(), data, used });
    return { data, used, fromCache: false };
  })();

  inflightResults.set(key, attempt);
  try { return await attempt; } finally { inflightResults.delete(key); }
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
  const rawParts = splitInputs(inputHandle.value);
  if (!rawParts.length) { mostrarEstado('Entrada no válida. Usa @handle, un link de YouTube o un ID UC…', 'error'); return; }

  const queries = [];
  for (const part of rawParts) {
    const q = parseInput(part);
    if (q) queries.push({ raw: part, q });
  }
  if (!queries.length) { mostrarEstado('Ninguna de las entradas es un formato válido.', 'error'); return; }

  busy = true;
  btnConvertir.disabled = true;
  mediaContainer.classList.add('oculto');
  if (vidCountCtrl) vidCountCtrl.abort();
  const ex = $('extraInfo'); if (ex) ex.remove();
  mostrarEstado(`Cargando instancias (${queries.length} canal${queries.length > 1 ? 'es' : ''})…`, '');

  try {
    const lists = await loadInstances();
    const results = [];
    const failed = [];

    for (let i = 0; i < queries.length; i += CFG.PARALLEL_MULTI) {
      const chunk = queries.slice(i, i + CFG.PARALLEL_MULTI);
      mostrarEstado(`Resolviendo ${i + 1}–${Math.min(i + CFG.PARALLEL_MULTI, queries.length)} de ${queries.length}…`, '');
      const settled = await Promise.allSettled(chunk.map(({ q }) =>
        q.kind === 'video' ? resolveVideoToChannel(q, lists) : resolveSingle(q, lists)
      ));
      settled.forEach((r, idx) => {
        if (r.status === 'fulfilled') results.push({ ...r.value, raw: chunk[idx].raw });
        else failed.push({ raw: chunk[idx].raw, error: r.reason?.message || 'Error' });
      });
    }

    if (!results.length) {
      renderError(failed.map(f => `${f.raw}: ${f.error}`));
      return;
    }

    totalSearches += results.length;
    renderResults(results, failed);
    results.slice(0, 3).forEach(r => addToHistory(r.data));
    renderHistory();
  } finally {
    busy = false;
    btnConvertir.disabled = false;
  }
}

/* ================= RENDER ================= */
function renderResults(results, failed) {
  if (results.length === 1) renderSingleResult(results[0]);
  else renderMultiResult(results, failed);
}

function renderSingleResult(r) {
  const { data, used, fromCache } = r;
  const link = 'https://www.youtube.com/channel/' + data.id;
  currentName = sanitizeFilename(data.name);
  currentAvatar = safeHttpUrl(data.avatar);
  currentBanner = safeHttpUrl(data.banner);

  const via = fromCache ? 'caché' : host(used.base);
  const verifiedBadge = data.verified ? ' <span style="color:#3ea6ff;font-size:.8em;">✓</span>' : '';
  const joinedText = data.joined ? ' • Desde ' + fmtDate(data.joined) : '';

  resultado.innerHTML =
    `<strong>${escapeHTML(data.name)}</strong>${verifiedBadge}${fmtSubs(data.subs)}${escapeHTML(joinedText)}<br>` +
    `<span style="font-size:.75rem;color:var(--text-secondary)">vía ${escapeHTML(via)} • Sesión: ${totalSearches}</span><br>` +
    `<a href="${escapeHTML(link)}" target="_blank" rel="noopener" style="color:inherit;">${escapeHTML(link)}</a> ` +
    `<button id="btnCopiar" style="padding:4px 10px;font-size:.8rem;width:auto;">Copiar</button> ` +
    `<button id="btnExportar" style="padding:4px 10px;font-size:.8rem;width:auto;">Exportar</button>`;
  resultado.className = 'resultado exito';
  resultado.classList.remove('oculto');

  attachCopiarBtn(link);
  attachExportarBtn(data);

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

  renderExtra(data, used);
}

function renderMultiResult(results, failed) {
  const lines = results.map(r => {
    const link = 'https://www.youtube.com/channel/' + r.data.id;
    const verified = r.data.verified ? ' ✓' : '';
    return `• <strong>${escapeHTML(r.data.name)}</strong>${verified}${fmtSubs(r.data.subs)}<br>` +
      `&nbsp;&nbsp;<a href="${escapeHTML(link)}" target="_blank" rel="noopener" style="color:inherit;font-size:.85rem;">${escapeHTML(link)}</a>`;
  });
  const failLines = failed.map(f =>
    `• <span style="color:var(--error)">${escapeHTML(f.raw)}: ${escapeHTML(f.error)}</span>`
  );

  resultado.innerHTML =
    `<strong>${results.length} canales resueltos</strong>` +
    ` <span style="font-size:.75rem;color:var(--text-secondary)">Sesión: ${totalSearches}</span><br>` +
    lines.join('<br>') +
    (failLines.length ? '<br><br><strong>Errores:</strong><br>' + failLines.join('<br>') : '');
  resultado.className = 'resultado exito';
  resultado.classList.remove('oculto');
}

function renderExtra(data, used) {
  extraShownId = data.id;
  let box = $('extraInfo');
  if (!box) {
    box = document.createElement('div');
    box.id = 'extraInfo';
    box.style.marginTop = '12px';
    resultado.insertAdjacentElement('afterend', box);
  }

  const vids = data.videos == null ? 'buscando…'
    : (typeof data.videos === 'number' ? new Intl.NumberFormat('es').format(data.videos) : data.videos);
  const desc = (data.description || '').trim();

  let altLinks = '';
  if (used && used.backend === 'invidious') {
    const u = safeHttpUrl(used.base + '/channel/' + data.id);
    if (u) altLinks = `<div style="margin-top:6px;font-size:.75rem;"><span style="color:var(--text-secondary)">Ver en:</span> ` +
      `<a href="${escapeHTML(u)}" target="_blank" rel="noopener" style="color:inherit;">${escapeHTML(host(used.base))}</a></div>`;
  } else if (used && used.backend === 'piped') {
    altLinks = `<div style="margin-top:6px;font-size:.75rem;"><span style="color:var(--text-secondary)">Ver en:</span> ` +
      `<a href="https://piped.video/channel/${escapeHTML(data.id)}" target="_blank" rel="noopener" style="color:inherit;">piped.video</a></div>`;
  }

  box.innerHTML =
    `<div style="font-size:.9rem;margin-bottom:8px;">🎬 Vídeos: <strong id="vidCount">${escapeHTML(String(vids))}</strong><span id="vidWhy"></span></div>` +
    altLinks +
    (desc
      ? `<details style="font-size:.85rem;margin-top:8px;"><summary style="cursor:pointer;color:var(--accent);">Descripción del canal</summary>` +
        `<p style="white-space:pre-wrap;margin-top:8px;color:var(--text-secondary);max-height:220px;overflow:auto;">${escapeHTML(desc)}</p></details>`
      : `<div style="font-size:.8rem;color:var(--text-secondary);">Este canal no tiene descripción.</div>`);

  if (data.videos == null) {
    if (vidCountCtrl) vidCountCtrl.abort();
    vidCountCtrl = new AbortController();
    fetchVideoCount(data.id, vidCountCtrl.signal).then(res => {
      if (extraShownId !== data.id) return;
      const el = $('vidCount');
      if (res.value != null) {
        data.videos = res.value;
        if (el) el.textContent = res.value;
      } else {
        if (el) el.textContent = 'no disponible';
        const why = $('vidWhy');
        if (why && res.diag.length) {
          why.innerHTML = ` <details style="display:inline;font-size:.75rem;">` +
            `<summary style="cursor:pointer;color:var(--text-secondary)">¿por qué?</summary>` +
            `<pre style="white-space:pre-wrap;font-size:.75rem;margin-top:4px;">${res.diag.map(escapeHTML).join('\n')}</pre></details>`;
        }
      }
    });
  }
}

function renderHistory() {
  let hist = $('historyBox');
  if (!hist) {
    hist = document.createElement('div');
    hist.id = 'historyBox';
    hist.style.cssText = 'margin-top:12px;padding-top:12px;border-top:1px solid #333;';
    mediaContainer.insertAdjacentElement('afterend', hist);
  }
  hist.innerHTML = '';
  if (!searchHistory.length) return;

  const lbl = document.createElement('div');
  lbl.textContent = 'Historial reciente:';
  lbl.style.cssText = 'font-size:.8rem;color:var(--text-secondary);margin-bottom:6px;';
  hist.appendChild(lbl);

  for (const h of searchHistory) {
    const b = document.createElement('button');
    b.style.cssText = 'padding:3px 8px;font-size:.75rem;margin:2px;width:auto;background:#2a2a2a;color:var(--text-primary);border:1px solid #444;border-radius:999px;';
    const av = safeHttpUrl(h.avatar);
    if (av) {
      const img = document.createElement('img');
      img.src = av; img.alt = '';
      img.style.cssText = 'width:18px;height:18px;border-radius:50%;vertical-align:middle;margin-right:4px;';
      b.appendChild(img);
    }
    b.appendChild(document.createTextNode(h.name.slice(0, 24)));
    b.title = h.id;
    b.addEventListener('click', () => { if (busy) return; inputHandle.value = h.id; resolverCanal(); });
    hist.appendChild(b);
  }

  const clr = document.createElement('button');
  clr.textContent = '✕ limpiar';
  clr.style.cssText = 'padding:3px 8px;font-size:.7rem;margin:2px;width:auto;background:transparent;color:var(--text-secondary);border:1px solid #333;border-radius:999px;';
  clr.addEventListener('click', () => { searchHistory = []; saveHistory(); renderHistory(); });
  hist.appendChild(clr);
}

function attachCopiarBtn(link) {
  const btn = $('btnCopiar');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(link); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = link; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
    }
    btn.textContent = '✓ Copiado';
    setTimeout(() => { btn.textContent = 'Copiar'; }, 1500);
  });
}

function attachExportarBtn(data) {
  const btn = $('btnExportar');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const txt = [
      `Canal: ${data.name}`,
      `ID: ${data.id}`,
      `URL: https://www.youtube.com/channel/${data.id}`,
      data.subs != null ? `Suscriptores: ${data.subs}` : '',
      data.videos != null ? `Vídeos: ${data.videos}` : '',
      data.joined ? `Unido: ${fmtDate(data.joined)}` : '',
      data.verified ? 'Verificado: sí' : '',
      '',
      'Descripción:',
      data.description || '(sin descripción)'
    ].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(txt);
      btn.textContent = '✓ Copiado';
      setTimeout(() => { btn.textContent = 'Exportar'; }, 1500);
    } catch {
      alert('No se pudo copiar. Aquí está el texto:\n\n' + txt);
    }
  });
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
  if (!msg) { resultado.innerHTML = ''; resultado.classList.add('oculto'); return; }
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
  url = safeHttpUrl(url);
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
    window.open(url, '_blank', 'noopener');
    alert('No se pudo descargar automáticamente. Se abrió la imagen: mantén pulsado para guardarla.');
  }
  btn.disabled = false; btn.textContent = old;
}

btnDownloadAvatar.addEventListener('click', e => descargarImagen(currentAvatar, currentName + '_avatar', e.currentTarget));
btnDownloadBanner.addEventListener('click', e => descargarImagen(currentBanner, currentName + '_banner', e.currentTarget));

/* ================= PRECARGA ================= */
loadInstances().catch(() => {});
renderHistory();