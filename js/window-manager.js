(() => {
  'use strict';
  const layer = document.getElementById('windowLayer');
  if (!layer) return;
  let topZ = 20;
  const windows = new Map();
  const GEOMETRY_KEY = 'ed-os-window-geometry-v1';
  let geometry = {};
  try {
    const saved = JSON.parse(localStorage.getItem(GEOMETRY_KEY) || '{}');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) geometry = saved;
  } catch (_) {}

  function saveGeometry(win) {
    const name = win.dataset.appWindow;
    if (!name || win.classList.contains('maximized') || win.hidden) return;
    const rect = win.getBoundingClientRect();
    geometry[name] = {
      left: Math.round(rect.left), top: Math.round(rect.top),
      width: Math.round(rect.width), height: Math.round(rect.height)
    };
    try { localStorage.setItem(GEOMETRY_KEY, JSON.stringify(geometry)); } catch (_) {}
  }

  function restoreGeometry(win, name) {
    const saved = geometry[name];
    if (!saved || typeof saved !== 'object') return;
    const width = Math.max(280, Math.min(Number(saved.width) || 560, window.innerWidth - 16));
    const height = Math.max(180, Math.min(Number(saved.height) || 390, window.innerHeight - 110));
    const left = Math.max(0, Math.min(Number(saved.left) || 0, window.innerWidth - Math.min(width, 140)));
    const top = Math.max(64, Math.min(Number(saved.top) || 72, window.innerHeight - 90));
    win.style.left = left + 'px';
    win.style.top = top + 'px';
    win.style.width = width + 'px';
    win.style.height = height + 'px';
    win.style.transform = 'none';
  }

  const frame = (name, src) => '<iframe class="app-frame" title="' + name + '" src="' + src + '"></iframe>';
  const definitions = {
    'Google': '<div class="google-home" style="display:flex;flex-direction:column;height:100%;min-height:0"><div class="google-native-toolbar" style="display:flex;flex-wrap:wrap;gap:7px;align-items:center;padding:0 0 12px;border-bottom:1px solid #eceef1;margin-bottom:12px"><strong style="font-size:13px;margin-right:5px">Internet</strong><button type="button" data-google-url="https://www.google.com/">Google</button><button type="button" data-google-url="https://chatgpt.com/">ChatGPT</button><button type="button" data-google-url="https://www.youtube.com/">YouTube</button><button type="button" data-google-url="https://mail.google.com/">Gmail</button><button type="button" data-google-url="https://drive.google.com/">Drive</button><button type="button" data-google-url="https://maps.google.com/">Maps</button></div><div data-google-web-surface style="position:relative;flex:1;min-height:220px;background:#fff;border:1px solid #e6e9ee;border-radius:12px;overflow:hidden"><p class="window-note" style="padding:18px">Abriendo Google…</p></div><form data-google-search class="freedom-form"><label>Buscar en Google</label><input name="query" type="search" required maxlength="2048" autocomplete="off" placeholder="Busca en Google…"><button type="submit">Buscar en Google ↗</button></form><form data-google-address class="freedom-form"><label>Dirección web</label><input name="address" type="text" required maxlength="2048" autocomplete="url" placeholder="https://www.ejemplo.com"><button type="submit">Ir a la página ↗</button></form><div class="google-recent"><strong>Últimas páginas abiertas</strong><div data-google-recent class="window-note">Todavía no has abierto ninguna página.</div></div><p class="window-note" data-google-status aria-live="polite">Google se abrirá dentro de Eden cuando se ejecute la versión de Windows.</p></div>',
    'Inicio': '<p class="window-note">Escritorio principal. Abre las aplicaciones desde el dock.</p><p class="window-note">Puedes mantener varias ventanas abiertas, moverlas, minimizarlas y maximizarlas.</p>',
    'Archivos': frame('Archivos', './apps/archivos.html'),
    'Ajustes': frame('Ajustes', './apps/ajustes.html'),
    'Eden Connect': frame('Eden Connect', './connect.html'),
    'Eden Ecosystem': frame('Eden Ecosystem', './apps/ecosystem.html'),
    'E-Taber': frame('E-Taber', './apps/etaber.html'),
    'Navegador': '<p class="window-note">Busca en Internet como en un buscador normal. Escribe una pregunta, tema o dirección web y pulsa Enter. Los resultados se abrirán en una pestaña del navegador del dispositivo.</p><form data-browser-form class="freedom-form"><label>¿Qué quieres buscar?</label><input name="query" type="search" required maxlength="2048" autocomplete="off" placeholder="Busca en Internet o escribe una web…"><label>Motor de búsqueda</label><select name="engine"><option value="https://www.google.com/search?q=">Google</option><option value="https://www.bing.com/search?q=">Bing</option><option value="https://duckduckgo.com/?q=">DuckDuckGo</option></select><button type="submit">Buscar en Internet ↗</button></form><div class="freedom-shortcuts"><span class="window-note">Accesos rápidos</span><button type="button" data-browser-url="https://www.youtube.com/">YouTube</button><button type="button" data-browser-url="https://www.wikipedia.org/">Wikipedia</button><button type="button" data-browser-url="https://www.tiktok.com/">TikTok</button><button type="button" data-browser-url="https://www.instagram.com/">Instagram</button></div><p class="window-note" data-browser-status aria-live="polite">Google está seleccionado. Puedes cambiar el buscador cuando quieras.</p>',
    'Eden Freedom': '<p class="window-note">Busca en Internet o abre directamente una dirección. Los sitios se abren en una pestaña del navegador; el inicio de sesión lo realiza el propio sitio.</p><form data-freedom-search class="freedom-form"><label>Buscar o escribir una dirección</label><input name="q" type="search" required maxlength="240" placeholder="Ej.: TikTok, noticias o tiktok.com"><label>Buscador para búsquedas de texto</label><select name="engine"><option value="duckduckgo">DuckDuckGo</option><option value="google">Google</option><option value="bing">Bing</option></select><button type="submit">Buscar / abrir</button></form><div class="freedom-shortcuts"><span class="window-note">Accesos directos</span><button type="button" data-freedom-site="https://www.tiktok.com/">TikTok</button><button type="button" data-freedom-site="https://www.youtube.com/">YouTube</button><button type="button" data-freedom-site="https://www.instagram.com/">Instagram</button><button type="button" data-freedom-site="https://www.wikipedia.org/">Wikipedia</button></div><form data-freedom-download class="freedom-form"><label>Abrir un enlace</label><input name="url" type="text" required maxlength="2048" placeholder="https://sitio.com"><button type="submit">Abrir sitio / archivo</button></form><p class="window-note">Escribe tu contraseña únicamente en la página oficial. Eden-OS nunca te la pedirá ni puede retirar bloqueos impuestos por el navegador, la red o el administrador del dispositivo.</p><p class="window-note" data-freedom-message aria-live="polite">Listo para abrir sitios y búsquedas.</p>',
    'Asistente Eden': '<p class="window-note"><strong>El asistente Eden aún no está conectado.</strong></p><p class="window-note">No voy a simular una inteligencia artificial ni afirmar que razona cuando todavía no existe un motor propio integrado. Esta ventana queda preparada para una futura integración.</p>',
    'Terminal': '<p class="window-note">Terminal experimental del escritorio. No ejecuta comandos del sistema ni programas nativos.</p><div data-terminal-output style="background:#111827;color:#d7e3ff;border-radius:10px;padding:12px;min-height:180px;max-height:260px;overflow:auto;font:12px/1.6 ui-monospace,monospace;white-space:pre-wrap"></div><form data-terminal-form style="display:flex;gap:8px;margin-top:10px"><input aria-label="Comando" maxlength="512" autocomplete="off" spellcheck="false" style="flex:1;min-width:0;padding:10px;border:1px solid #dce2eb;border-radius:9px" placeholder="Escribe help…"><button type="submit">Ejecutar</button></form>',
    'Buscar': '<label class="search-label" for="edSearchInput">Buscar en Eden-OS</label><input class="system-search-input" id="edSearchInput" data-search-input type="search" placeholder="Aplicaciones, tareas y archivos…" autocomplete="off"><div data-search-results></div>',
    'Notificaciones': '<div class="notification-toolbar"><p class="window-note">Avisos recientes de este navegador.</p><button type="button" class="window-control" data-clear-notifications>Limpiar</button></div><div data-notification-list></div>'
  };

  function postNativeGoogle(action, extra = {}) {
    const bridge = window.chrome?.webview;
    if (!bridge || typeof bridge.postMessage !== 'function') return false;
    const google = windows.get('Google');
    const surface = google?.querySelector('[data-google-web-surface]');
    const rect = surface?.getBoundingClientRect();
    bridge.postMessage({
      type: 'eden-google-surface',
      action,
      left: rect?.left ?? 0,
      top: rect?.top ?? 0,
      width: rect?.width ?? 0,
      height: rect?.height ?? 0,
      ...extra
    });
    return true;
  }

  function syncNativeGoogleSurface() {
    const bridge = window.chrome?.webview;
    if (!bridge || typeof bridge.postMessage !== 'function') return;
    const google = windows.get('Google');
    const visible = [...windows.values()].filter(win => !win.hidden);
    const active = visible.sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0];
    if (!google || google.hidden || active !== google) {
      bridge.postMessage({ type: 'eden-google-surface', action: 'hide' });
      return;
    }
    postNativeGoogle('rect');
  }

  function focus(win) {
    topZ += 1;
    win.style.zIndex = String(topZ);
    win.focus({ preventScroll: true });
    syncNativeGoogleSurface();
  }

  function cycleWindows() {
    const visible = [...windows.values()].filter(win => !win.hidden);
    if (!visible.length) return;
    const active = visible.reduce((best, win) =>
      Number(win.style.zIndex) > Number(best.style.zIndex) ? win : best
    );
    const index = visible.indexOf(active);
    focus(visible[(index + 1) % visible.length]);
  }
  function close(name) {
    const win = windows.get(name);
    if (win) { win._edenGoogleResizeObserver?.disconnect(); win.remove(); windows.delete(name); syncNativeGoogleSurface(); }
  }
  function makeDraggable(win, bar) {
    let drag = null;
    bar.addEventListener('pointerdown', event => {
      if (event.target.closest('button') || win.classList.contains('maximized')) return;
      focus(win);
      const rect = win.getBoundingClientRect();
      drag = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
      bar.setPointerCapture(event.pointerId);
    });
    bar.addEventListener('pointermove', event => {
      if (!drag) return;
      const left = Math.max(0, Math.min(window.innerWidth - 140, drag.left + event.clientX - drag.x));
      const top = Math.max(0, Math.min(window.innerHeight - 90, drag.top + event.clientY - drag.y));
      win.style.left = left + 'px'; win.style.top = top + 'px'; win.style.transform = 'none';
      if (win.dataset.appWindow === 'Google') syncNativeGoogleSurface();
    });
    const stop = () => { drag = null; };
    bar.addEventListener('pointerup', stop);
    bar.addEventListener('pointercancel', stop);
  }

  function bindGoogle(root) {
    const searchForm = root.querySelector('[data-google-search]');
    const addressForm = root.querySelector('[data-google-address]');
    const status = root.querySelector('[data-google-status]');
    const recent = root.querySelector('[data-google-recent]');
    if (!searchForm || !addressForm || !status) return;
    const nativeMode = !!window.chrome?.webview;
    const nativeSurface = root.querySelector('[data-google-web-surface]');
    if (nativeMode) {
      searchForm.hidden = true;
      addressForm.hidden = true;
      const recentBlock = root.querySelector('.google-recent');
      if (recentBlock) recentBlock.hidden = true;
      status.textContent = 'Google se está mostrando dentro de Eden. Las páginas y sesiones las gestiona el motor web de Windows.';
    } else if (nativeSurface) {
      nativeSurface.hidden = true;
    }
    const HISTORY_KEY = 'eden-google-recent-v1';
    let history = [];
    try {
      const stored = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      if (Array.isArray(stored)) history = stored.filter(item => item && typeof item.url === 'string').slice(0, 8);
    } catch (_) {}

    function renderHistory() {
      if (!recent) return;
      recent.replaceChildren();
      if (!history.length) { recent.textContent = 'Todavía no has abierto ninguna página.'; return; }
      history.slice(0, 6).forEach(item => {
        const link = document.createElement('a');
        link.href = item.url;
        link.textContent = item.label || item.url;
        link.target = 'edenInternet';
        link.rel = 'noopener noreferrer';
        link.style.cssText = 'display:block;padding:7px 0;border-top:1px solid #eceef1;font-size:12px;overflow-wrap:anywhere';
        link.addEventListener('click', event => { event.preventDefault(); launch(item.url, item.label || item.url); });
        recent.append(link);
      });
    }

    function remember(url, label) {
      history = [{ url, label, openedAt: Date.now() }, ...history.filter(item => item.url !== url)].slice(0, 8);
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch (_) {}
      renderHistory();
    }

    function openPage(destination, label) {
      if (postNativeGoogle('navigate', { url: destination, label })) {
        status.textContent = 'Abriendo ' + label + ' dentro de Eden…';
        remember(destination, label);
        return;
      }
      const opened = window.open(destination, 'edenInternet');
      if (opened) {
        try { opened.opener = null; } catch (_) {}
        status.textContent = 'Abriendo ' + label + ' en una pestaña real del navegador…';
        remember(destination, label);
      } else {
        status.replaceChildren(document.createTextNode('El navegador ha bloqueado la pestaña. '));
        const link = document.createElement('a');
        link.href = destination; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.textContent = 'Abrir ' + label;
        status.append(link);
      }
    }

    function launch(rawValue, forcedLabel) {
      const raw = String(rawValue || '').trim();
      if (!raw) { status.textContent = 'Escribe algo para buscar o una dirección web.'; return; }
      let destination = '';
      let label = forcedLabel || raw;
      const looksLikeUrl = /^(https?:\/\/|www\.)/i.test(raw) || /^[a-z0-9-]+\.[a-z]{2,}([/:?#]|$)/i.test(raw);
      if (looksLikeUrl) {
        try {
          const candidate = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
          const parsed = new URL(candidate);
          if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname.includes('.')) throw new Error('URL no válida');
          destination = parsed.href;
          label = parsed.hostname;
        } catch (_) { status.textContent = 'La dirección no es válida. Usa una dirección http o https.'; return; }
      } else if (/^https?:\/\//i.test(raw)) {
        destination = raw;
      } else {
        destination = 'https://www.google.com/search?q=' + encodeURIComponent(raw);
        label = 'Google: ' + raw;
      }
      openPage(destination, label);
    }

    searchForm.addEventListener('submit', event => {
      event.preventDefault();
      launch(searchForm.querySelector('[name="query"]')?.value);
    });
    addressForm.addEventListener('submit', event => {
      event.preventDefault();
      launch(addressForm.querySelector('[name="address"]')?.value);
    });
    root.querySelectorAll('[data-google-url]').forEach(button => {
      button.addEventListener('click', () => launch(button.dataset.googleUrl, button.textContent.trim()));
    });
    renderHistory();
    if (nativeMode) postNativeGoogle('show', { url: 'https://www.google.com/' });
  }

  function bindBrowser(root) {
    const form = root.querySelector('[data-browser-form]');
    const status = root.querySelector('[data-browser-status]');
    if (!form || !status) return;

    function showStatus(message, href) {
      status.replaceChildren(document.createTextNode(message));
      if (href) {
        const link = document.createElement('a');
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = ' Abrir resultados';
        link.style.fontWeight = '650';
        link.style.marginLeft = '5px';
        status.append(link);
      }
    }

    function launch(value) {
      const raw = String(value || '').trim();
      if (!raw) { showStatus('Escribe algo para buscar.'); return; }

      let destination = '';
      const looksLikeUrl = /^(https?:\/\/|www\.)/i.test(raw) ||
        /^[a-z0-9-]+\.[a-z]{2,}([/:?#]|$)/i.test(raw);
      if (looksLikeUrl) {
        try {
          const candidate = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
          const parsed = new URL(candidate);
          if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname.includes('.')) {
            showStatus('La dirección no es válida.'); return;
          }
          destination = parsed.href;
        } catch (_) { showStatus('No se reconoce esa dirección web.'); return; }
      } else {
        const engine = form.querySelector('[name="engine"]').value;
        if (!['https://www.google.com/search?q=','https://www.bing.com/search?q=','https://duckduckgo.com/?q='].includes(engine)) {
          showStatus('Buscador no válido.'); return;
        }
        destination = engine + encodeURIComponent(raw);
      }

      // Open synchronously inside the user's submit/click gesture to reduce popup blocking.
      const opened = window.open(destination, '_blank');
      if (opened) { try { opened.opener = null; } catch (_) {} }
      if (opened) {
        showStatus(looksLikeUrl ? 'Abriendo el sitio solicitado…' : 'Abriendo los resultados de búsqueda…');
      } else {
        showStatus('El navegador bloqueó la pestaña nueva. Usa este enlace:', destination);
      }
    }

    form.addEventListener('submit', event => {
      event.preventDefault();
      launch(form.querySelector('[name="query"]').value);
    });
    root.querySelectorAll('[data-browser-url]').forEach(button => {
      button.addEventListener('click', () => launch(button.dataset.browserUrl));
    });
  }

  function open(name) {
    let win = windows.get(name);
    if (win) { win.hidden = false; win.classList.remove('minimized'); focus(win); return; }
    win = document.createElement('section');
    win.className = 'window open managed-window';
    win.dataset.appWindow = name;
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-label', name);
    win.tabIndex = -1;
    win.style.zIndex = String(++topZ);
    win.innerHTML = '<header class="window-head"><h2></h2><div class="window-controls"><button type="button" class="window-control minimize" aria-label="Minimizar" title="Minimizar">−</button><button type="button" class="window-control maximize" aria-label="Maximizar" title="Maximizar">□</button><button type="button" class="window-control close" aria-label="Cerrar" title="Cerrar">×</button></div></header><div class="window-content"></div>';
    win.querySelector('h2').textContent = name;
    win.querySelector('.window-content').innerHTML = definitions[name] || '<p class="window-note">Esta aplicación todavía no está implementada.</p>';
    layer.append(win); windows.set(name, win);
    restoreGeometry(win, name);
    document.dispatchEvent(new CustomEvent('ed-os:window-opened', { detail: { name, element: win } }));
    if (name === 'Google') {
      bindGoogle(win);
      if (typeof ResizeObserver !== 'undefined') {
        win._edenGoogleResizeObserver = new ResizeObserver(syncNativeGoogleSurface);
        win._edenGoogleResizeObserver.observe(win);
      }
    }
    if (name === 'Navegador') bindBrowser(win);
    makeDraggable(win, win.querySelector('.window-head'));
    win.addEventListener('pointerdown', () => focus(win));
    win.addEventListener('pointerup', () => saveGeometry(win));
    win.querySelector('.minimize').addEventListener('click', () => { win.hidden = true; win.classList.add('minimized'); syncNativeGoogleSurface(); });
    win.querySelector('.maximize').addEventListener('click', event => {
      const maximized = win.classList.toggle('maximized');
      event.currentTarget.textContent = maximized ? '❐' : '□';
      event.currentTarget.title = maximized ? 'Restaurar' : 'Maximizar';
      event.currentTarget.setAttribute('aria-label', event.currentTarget.title);
      if (!maximized) { win.style.left = ''; win.style.top = ''; win.style.width = ''; win.style.height = ''; win.style.transform = ''; restoreGeometry(win, name); }
      else { try { localStorage.setItem(GEOMETRY_KEY, JSON.stringify(geometry)); } catch (_) {} }
      syncNativeGoogleSurface();
    });
    win.querySelector('.close').addEventListener('click', () => close(name));
    if (window.innerWidth < 620) win.classList.add('mobile-window');
    syncNativeGoogleSurface();
  }

  window.addEventListener('resize', syncNativeGoogleSurface);
  document.addEventListener('ed-os:open-app', event => { if (event.detail && typeof event.detail.name === 'string') open(event.detail.name); });
  document.querySelectorAll('[data-app]').forEach(button => button.addEventListener('click', () => open(button.dataset.app)));
  document.getElementById('ed')?.addEventListener('click', () => open('Asistente Eden'));
  document.addEventListener('keydown', event => {
    if (event.altKey && event.key === 'Tab') {
      event.preventDefault();
      cycleWindows();
      return;
    }
    if (event.key === 'Escape') {
      const active = [...windows.values()].filter(win => !win.hidden).sort((a,b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0];
      if (active) close(active.dataset.appWindow);
    }
  });
})();
