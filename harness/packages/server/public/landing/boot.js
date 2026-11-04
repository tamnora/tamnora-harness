(function () {
  var THEMES = ['paper', 'github', 'dark', 'mocha'];
  var DARK = ['dark', 'mocha'];
  var theme = null;
  try {
    theme = localStorage.getItem('tamnora-console-theme');
  } catch {
    theme = null;
  }
  if (THEMES.indexOf(theme) < 0) {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'paper';
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.scheme = DARK.indexOf(theme) >= 0 ? 'dark' : 'light';
})();
