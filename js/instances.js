'use strict';

let listsInflight = null;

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

function setLastGood(b, base) {
  try { localStorage.setItem('ytr_lastgood_v1', JSON.stringify({ backend: b, base })); } catch {}
}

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