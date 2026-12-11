/* Screen colours: dark, light, or match the phone (light by day, dark at night
   when the phone's Appearance is set to Automatic). Loaded in <head> before the
   page draws, so the chosen colours show from the first frame with no flash.
   Default (Dec 10 2026, Troy's decision): match the phone.
   The choice is kept on this phone or computer only.
   Adding ?theme=light, ?theme=dark or ?theme=auto to the address sets it too. */
(function () {
  var KEY = 'gm-theme';
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function saved() {
    // No choice made yet: follow the phone (light by day, dark at night).
    try { return localStorage.getItem(KEY) || 'auto'; } catch (e) { return 'auto'; }
  }
  function apply() {
    var choice = saved();
    // 'auto' is dark only when the phone says so; if it can't tell, light.
    var look = choice === 'auto' ? (media && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : choice;
    document.documentElement.setAttribute('data-theme', look);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', look === 'light' ? '#05223F' : '#0A1526');
  }

  try {
    var fromUrl = new URLSearchParams(location.search).get('theme');
    if (fromUrl === 'light' || fromUrl === 'dark' || fromUrl === 'auto') localStorage.setItem(KEY, fromUrl);
  } catch (e) { /* private browsing: fall back to matching the phone */ }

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
