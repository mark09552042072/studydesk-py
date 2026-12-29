/* StudyDesk theme: loaded in <head> before first paint (no flash). Shared by every page.
   data-palette = paper | navy | fresh      data-theme = light | dark */
(function () {
  "use strict";
  var PALETTES = ["paper", "navy", "fresh"];
  var KP = "studydesk_palette", KT = "studydesk_theme";
  var root = document.documentElement;
  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function osDark() { return !!(window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches); }

  var palette = read(KP); if (PALETTES.indexOf(palette) < 0) palette = "paper";
  var theme = read(KT); if (theme !== "light" && theme !== "dark") theme = osDark() ? "dark" : "light";
  function apply() {
    root.setAttribute("data-palette", palette);
    root.setAttribute("data-theme", theme);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim() || "#f6f1e7");
    document.dispatchEvent(new CustomEvent("sd-theme", { detail: { palette: palette, theme: theme } }));
  }
  apply();
  window.SDTheme = {
    palettes: PALETTES,
    get: function () { return { palette: palette, theme: theme }; },
    setPalette: function (p) { if (PALETTES.indexOf(p) < 0) return; palette = p; write(KP, p); apply(); },
    setTheme: function (t) { if (t !== "light" && t !== "dark") return; theme = t; write(KT, t); apply(); },
    toggle: function () { this.setTheme(theme === "dark" ? "light" : "dark"); }
  };
})();
