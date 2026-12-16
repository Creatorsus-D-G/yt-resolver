'use strict';

let busy = false;
let totalSearches = 0;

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
    try { history.replaceState(null, '', '?q=' + encodeURIComponent(rawParts.join(','))); } catch {}
    results.slice(0, 3).forEach(r => addToHistory(r.data));
    renderHistory();
  } finally {
    busy = false;
    btnConvertir.disabled = false;
  }
}

btnConvertir.addEventListener('click', resolverCanal);
inputHandle.addEventListener('keydown', e => { if (e.key === 'Enter' && !busy) resolverCanal(); });

/* ---------- Arranque ---------- */
loadHistory();
renderHistory();
loadInstances().catch(() => {});
/* ---------- Deep link: ?q=@handle (o varios) auto-resuelve al abrir ---------- */
const _q = new URLSearchParams(location.search).get('q');
if (_q) {
  inputHandle.value = _q;
  resolverCanal();
}
renderFooter();