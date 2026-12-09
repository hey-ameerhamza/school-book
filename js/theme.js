/* theme.js: applies the saved theme and text size. Loaded in <head> to avoid a flash. */
(function () {
  function getPreference() {
    try {
      var value = localStorage.getItem('sb_theme') || 'light';
      return ['system', 'light', 'dark'].indexOf(value) !== -1 ? value : 'light';
    } catch (e) { return 'light'; }
  }
  function put(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* storage blocked */ }
  }

  var root = document.documentElement;
  var preference = getPreference();
  var systemTheme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');

  function applyTheme() {
    var theme = preference === 'system' && systemTheme
      ? (systemTheme.matches ? 'dark' : 'light')
      : preference === 'system' ? 'light' : preference;
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-theme-mode', preference);
    root.style.colorScheme = theme;
  }

  applyTheme();
  if (systemTheme) {
    if (systemTheme.addEventListener) systemTheme.addEventListener('change', applyTheme);
    else if (systemTheme.addListener) systemTheme.addListener(applyTheme);
  }

  window.SBTheme = {
    set: function (name) {
      if (['system', 'light', 'dark'].indexOf(name) === -1) return;
      preference = name;
      put('sb_theme', name);
      applyTheme();
    },
    getPreference: function () { return preference; }
  };
})();