(function () {
  var root = document.documentElement;
  var THEMES = ['paper', 'dark', 'midnight', 'nord', 'dracula', 'solarized', 'solarized-dark', 'bosque', 'vino', 'arena', 'hielo', 'vercel', 'dark-plus', 'github', 'github-dark', 'mocha', 'ebano'];
  var DARK = ['dark', 'midnight', 'nord', 'dracula', 'solarized-dark', 'vercel', 'dark-plus', 'github-dark', 'mocha', 'ebano'];
  var appearance = null;
  try {
    appearance = JSON.parse(localStorage.getItem('tamnora-console-appearance') || 'null');
  } catch {
    appearance = null;
  }
  var theme = appearance && appearance.theme;
  if (!theme) {
    try {
      theme = localStorage.getItem('tamnora-console-theme');
    } catch {
      theme = null;
    }
  }
  if (theme === 'light') theme = 'paper';
  if (THEMES.indexOf(theme) < 0) {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'paper';
  }
  root.dataset.theme = theme;
  root.dataset.scheme = DARK.indexOf(theme) >= 0 ? 'dark' : 'light';
  // La consola resuelve el acceso con /api/auth/me; mientras tanto, oculta.
  root.dataset.auth = 'pending';
  if (!appearance) return;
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
