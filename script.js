'use strict';

(function () {
  const VER = 'utils-fix-v1';
  window.APP_VER = VER;

  const FILES = [
    'config.js',
    'utils.js',
    'instances.js',
    'resolvers.js',
    'wiki.js',
    'ui.js',
    'main.js'
  ];

  const base = ((document.currentScript && document.currentScript.src) || '')
    .replace(/[^/]*$/, '') + 'js/';

  let failed = false;

  function showError(file) {
    if (failed) return;
    failed = true;
    const box = document.getElementById('resultado');
    if (box) {
      box.className = 'resultado error';
      box.classList.remove('oculto');
      box.textContent = '⚠️ No se pudo cargar ' + file +
        '. Verifica que la carpeta js/ esté completa y subida.';
    }
    console.error('[loader] Falló:', file);
  }

  for (const f of FILES) {
    const s = document.createElement('script');
    s.src = base + f + '?v=' + VER;
    s.async = false; 
    s.onerror = () => showError(f);
    document.head.appendChild(s);
  }
})();