(function () {
  var THEMES = ['light', 'dark'];
  // Ids de los presets viejos: las cachés guardadas se migran a su tema.
  var LEGACY = { paper: 'light', github: 'light', mocha: 'dark' };
  var theme = null;
  try {
    theme = localStorage.getItem('tamnora-console-theme');
  } catch {
    theme = null;
  }
  if (LEGACY[theme]) theme = LEGACY[theme];
  if (THEMES.indexOf(theme) < 0) {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.scheme = theme;
})();
