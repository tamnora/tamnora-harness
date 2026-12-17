(function () {
  var root = document.documentElement;
  var THEMES = ['light', 'dark'];
  // Ids de los presets viejos: las cachés guardadas se migran a su tema.
  var LEGACY = { paper: 'light', github: 'light', mocha: 'dark' };
  // El color de la barra del navegador por tema (evita el flash antes de que
  // carguen los módulos, que son los que aplican la apariencia completa).
  var META = { light: '#f5efe2', dark: '#211912' };
  var appearance = null;
  try {
    appearance = JSON.parse(localStorage.getItem('tamnora-console-appearance') || 'null');
  } catch {
    appearance = null;
  }
  var theme = (appearance && appearance.theme) || null;
  if (!theme) {
    try {
      theme = localStorage.getItem('tamnora-console-theme');
    } catch {
      theme = null;
    }
  }
  if (LEGACY[theme]) theme = LEGACY[theme];
  if (THEMES.indexOf(theme) < 0) {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  root.dataset.theme = theme;
  root.dataset.scheme = theme;
  // La consola resuelve el acceso con /api/auth/me; mientras tanto, oculta.
  root.dataset.auth = 'pending';
  if (!appearance) return;
  // Paleta derivada: las variables vienen calculadas desde appearance.js, así
  // que no hay destello entre el primer paint y la carga de los módulos.
  var vars = appearance.vars || appearance.bgCss;
  if (vars && typeof vars === 'object') {
    for (var name in vars) {
      if (Object.prototype.hasOwnProperty.call(vars, name) && typeof vars[name] === 'string') {
        root.style.setProperty(name, vars[name]);
      }
    }
    if (vars['--bg']) {
      var themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) themeMeta.setAttribute('content', vars['--bg']);
    }
  } else if (META[theme]) {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', META[theme]);
  }
  if (appearance.fontCss) {
    root.style.setProperty('--sans', appearance.fontCss.sans);
    root.style.setProperty('--serif', appearance.fontCss.serif);
    root.style.setProperty('--mono', appearance.fontCss.mono);
    root.style.setProperty('--font', 'var(--sans)');
  }
  var href = appearance.google ? 'https://fonts.googleapis.com/css2?' + appearance.google + '&display=swap' : null;
  var flink = document.getElementById('tamnora-fonts');
  if (!href) {
    if (flink) flink.remove();
  } else if (!flink) {
    flink = document.createElement('link');
    flink.rel = 'stylesheet';
    flink.id = 'tamnora-fonts';
    flink.href = href;
    document.head.appendChild(flink);
  } else if (flink.getAttribute('href') !== href) {
    flink.setAttribute('href', href);
  }
  if (appearance.chatFont) root.style.setProperty('--chat-font', appearance.chatFont + 'px');
  if (appearance.scale) root.style.zoom = String(appearance.scale);
})();
