(function () {
  var root = document.documentElement;
  var PRESETS = ['paper', 'github', 'dark', 'mocha'];
  var DARK = ['dark', 'mocha'];
  // El color de la barra del navegador por preset (evita el flash antes de que
  // carguen los módulos, que son los que aplican la apariencia completa).
  var META = { paper: '#f5efe2', github: '#ffffff', dark: '#101107', mocha: '#211912' };
  var appearance = null;
  try {
    appearance = JSON.parse(localStorage.getItem('tamnora-console-appearance') || 'null');
  } catch {
    appearance = null;
  }
  // `preset` es el id del preset activo; las cachés viejas guardaban el id del
  // tema en `theme` (paper/github/dark/mocha), así que sirve el mismo camino.
  var preset = (appearance && (appearance.preset || appearance.theme)) || null;
  if (!preset) {
    try {
      preset = localStorage.getItem('tamnora-console-theme');
    } catch {
      preset = null;
    }
  }
  if (preset === 'light') preset = 'paper';
  if (PRESETS.indexOf(preset) < 0) {
    preset = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'paper';
  }
  root.dataset.theme = preset;
  root.dataset.scheme = DARK.indexOf(preset) >= 0 ? 'dark' : 'light';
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
  } else if (META[preset]) {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', META[preset]);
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
