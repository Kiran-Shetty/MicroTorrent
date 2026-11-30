(function () {
  try {
    var raw = localStorage.getItem("microtorrent_ui_prefs");
    var parsed = raw ? JSON.parse(raw) : {};
    var pref = parsed.themeCustomized === true && parsed.theme
      ? parsed.theme
      : (parsed.theme && parsed.theme !== "dark" ? parsed.theme : "system");
    var isDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var resolved = (!pref || pref === "system") ? (isDark ? "dark" : "light") : pref;
    document.documentElement.setAttribute("data-theme", resolved);
    document.documentElement.setAttribute("data-theme-pref", pref);
    if (parsed.density) document.documentElement.setAttribute("data-density", parsed.density);
  } catch (e) {}
})();
