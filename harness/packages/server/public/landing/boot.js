(function () {
  var THEMES = ['paper', 'dark', 'midnight', 'nord', 'dracula', 'solarized', 'solarized-dark', 'bosque', 'vino', 'vercel', 'dark-plus', 'github', 'github-dark'];
  var DARK = ['dark', 'midnight', 'nord', 'dracula', 'solarized-dark', 'vercel', 'dark-plus', 'github-dark'];
  var theme = null;
  try {
    theme = localStorage.getItem('tamnora-console-theme');
  } catch {
    theme = null;
  }
  if (theme === 'light') theme = 'paper';
  if (THEMES.indexOf(theme) < 0) {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'paper';
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.scheme = DARK.indexOf(theme) >= 0 ? 'dark' : 'light';
})();
