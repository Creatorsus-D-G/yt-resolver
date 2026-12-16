'use strict';

/* ---------- HTTP / Fetch ---------- */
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

/* ---------- Sanitización ---------- */
function escapeHTML(s) {
  return String(s).replace(/[&<>"'`\x00-\x1f\x7f]/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
    "'": '&#39;', '`': '&#96;'
  }[c]) || ('&#' + c.charCodeAt(0) + ';'));
}

// Decodifica JSON escapado por YouTube en strings: \u0026, \n, \", \/
function unesc(s) {
  return s ? String(s)
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&')
    .replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\//g, '/') : '';
}

// Quita tags HTML y decodifica entidades básicas
function stripHtml(s) {
  return (s == null ? '' : String(s))
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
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

function truncate(s, n) {
  if (s == null) return '';
  s = String(s);
  return s.length <= n ? s : s.slice(0, Math.max(0, n - 1)) + '…';
}

/* ---------- Formato de números ---------- */
function posNum(n) {
  return (typeof n === 'number' && isFinite(n) && n > 0) ? n : null;
}
function fmtSubs(n) {
  if (typeof n !== 'number' || n < 0) return '';
  return ' • ' + new Intl.NumberFormat('es').format(n) + ' suscriptores';
}

function fmtViews(n) {
  if (typeof n !== 'number' || n <= 0) return '';
  return ' • ' + new Intl.NumberFormat('es').format(n) + ' vistas';
}

// Convierte "1.2K", "3.4M", "1,234", "1,234.56" o "1234" → número
function parseNumber(s) {
  if (typeof s === 'number') return s;
  if (typeof s !== 'string') return null;
  s = s.trim().replace(/\s|videos?/gi, '');
  if (!s) return null;
  const m = s.match(/^([0-9.,]+)([KMBkmb])$/);
  if (m) {
    const num = parseFloat(m[1].replace(',', '.'));
    if (isNaN(num)) return null;
    const mult = { K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase()] || 1;
    return Math.round(num * mult);
  }
  // Formato "1,234" o "1.234,56" o "1,234.56"
  const cleaned = s.replace(/[^\d.,]/g, '');
  if (!cleaned) return null;
  // Si tiene coma y punto: asumir que el último es el decimal
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  let normalized = cleaned;
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) normalized = cleaned.replace(/\./g, '').replace(',', '.');
    else normalized = cleaned.replace(/,/g, '');
  } else if (lastComma > -1) {
    normalized = cleaned.replace(/,/g, '.');
  }
  const n = parseFloat(normalized);
  return isNaN(n) ? null : n;
}

/* ---------- Fechas ---------- */
function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es', { year: 'numeric', month: 'short', day: 'numeric' });
}

function fmtRelTime(ts) {
  if (!ts) return '';
  const d = typeof ts === 'number' && ts < 1e12 ? new Date(ts * 1000) : new Date(ts);
  if (isNaN(d.getTime())) return '';
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 0) return 'en el futuro';
  if (diff < 60) return 'hace un momento';
  const units = [
    ['año', 60 * 60 * 24 * 365],
    ['mes', 60 * 60 * 24 * 30],
    ['semana', 60 * 60 * 24 * 7],
    ['día', 60 * 60 * 24],
    ['hora', 60 * 60],
    ['minuto', 60]
  ];
  for (const [name, secs] of units) {
    const v = Math.floor(diff / secs);
    if (v >= 1) {
      if (name === 'día' && v === 1) return 'ayer';
      return 'hace ' + v + ' ' + name + (v === 1 ? '' : 's');
    }
  }
  return 'hace un momento';
}

/* ---------- Normalización de texto ---------- */
function norm(s) {
  return (s || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[\s._-]/g, '');
}

function host(base) { try { return new URL(base).host; } catch { return base; } }

/* ---------- Regex helpers ---------- */
function matchFirst(s, res) {
  for (const re of res) { const m = s.match(re); if (m) return m; }
  return null;
}

// numeric=true → convierte el resultado (ej "1.2K") a número;
// numeric=false (default) → solo devuelve el string limpio
function cleanVideoCount(s, numeric = false) {
  if (!s) return null;
  s = s.replace(/\s*videos?$/i, '').trim();
  return numeric ? parseNumber(s) : s;
}

/* ---------- Imágenes / URLs YT ---------- */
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

// Reescribe el parámetro de tamaño en la URL; el servidor redimensiona (menos datos)
function withSize(u, kind, size) {
  if (typeof u !== 'string' || !u) return u;
  const re = kind === 'avatar' ? /=s\d+/ : /=w\d+/;
  const param = (kind === 'avatar' ? '=s' : '=w') + size;
  if (re.test(u)) return u.replace(re, param);
  if (/yt3\.(googleusercontent|ggpht)\.com/.test(u)) return u + param;
  return u;
}

function extFromType(t) {
  return { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[t] || 'jpg';
}

// Conversión de formato garantizada por canvas (blob same-origin, sin taint)
async function convertBlob(blob, mime, quality) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('decode'));
      i.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (mime === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    ctx.drawImage(img, 0, 0);
    return await new Promise(res => canvas.toBlob(res, mime, quality));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ---------- Descarga / portapapeles ---------- */
function downloadBlob(blob, filename) {
  const u = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = u; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 15000); // Android cancela si se revoca inmediato
}

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch {
    const ta = document.createElement('textarea');
    ta.value = t; document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    return ok;
  }
}

/* ---------- Parser de inputs ---------- */
function splitInputs(raw) {
  return (raw || '').split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
}

function parseInput(raw) {
  let s = (raw || '').trim();
  if (!s) return null;
  try { s = decodeURIComponent(s); } catch {}
  s = s.replace(/^https?:\/\//i, '').replace(/^(?:www\.|m\.)/i, '');
  s = s.replace(/^youtu\.be\/([A-Za-z0-9_-]{11})/, 'youtube.com/watch?v=$1');

  if (RE_UC.test(s)) return { kind: 'id', value: s };
  let m;
  if ((m = s.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/i))) return { kind: 'id', value: m[1] };
  if ((m = s.match(/youtube\.com\/@([\p{L}\p{N}._·-]+)/iu))) return { kind: 'handle', value: m[1] };
  if ((m = s.match(/youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/i))) return { kind: 'video', value: m[1] };
  if ((m = s.match(/youtube\.com\/user\/([\p{L}\p{N}._·-]+)/iu))) return { kind: 'user', value: m[1] };
  if ((m = s.match(/youtube\.com\/c\/([\p{L}\p{N}._·-]+)/iu))) return { kind: 'c', value: m[1] };
  if (/^@?[\p{L}\p{N}._·-]+$/u.test(s)) return { kind: 'handle', value: s.replace(/^@/, '') };
  return null;
}

function pickChannel(items, handle, nameFn) {
  if (!Array.isArray(items) || !items.length) return null;
  const h = norm(handle);
  return items.find(it => norm(it.handle) === h || norm(nameFn(it)) === h) || items[0];
}