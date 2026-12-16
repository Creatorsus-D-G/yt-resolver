'use strict';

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

function fmtViews(n) {
  if (typeof n !== 'number' || n < 0) return '';
  return ' • ' + new Intl.NumberFormat('es').format(n) + ' vistas';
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

/* ---------- Parser de inputs ---------- */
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