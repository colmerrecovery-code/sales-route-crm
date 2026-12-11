/* Screen colours: dark, light, or match the phone (light by day, dark at night
   when the phone's Appearance is set to Automatic). Loaded in <head> before the
   page draws, so the chosen colours show from the first frame with no flash.
   The choice is kept on this phone or computer only.
   Adding ?theme=light, ?theme=dark or ?theme=auto to the address sets it too. */
(function () {
  var KEY = 'gm-theme';
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function saved() {
    try { return localStorage.getItem(KEY) || 'dark'; } catch (e) { return 'dark'; }
  }
  function apply() {
    var choice = saved();
    var look = choice === 'auto' ? (media && media.matches ? 'light' : 'dark') : choice;
    document.documentElement.setAttribute('data-theme', look);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', look === 'light' ? '#05223F' : '#0A1526');
  }

  try {
    var fromUrl = new URLSearchParams(location.search).get('theme');
    if (fromUrl === 'light' || fromUrl === 'dark' || fromUrl === 'auto') localStorage.setItem(KEY, fromUrl);
  } catch (e) { /* private browsing: fall back to dark */ }

  apply();
  if (media) {
    if (media.addEventListener) media.addEventListener('change', apply);
    else if (media.addListener) media.addListener(apply);
  }

  window.gmTheme = {
    get: saved,
    set: function (choice) {
      try { localStorage.setItem(KEY, choice); } catch (e) {}
      apply();
    },
  };
})();
