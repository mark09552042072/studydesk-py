/* StudyDesk shared page code: theme buttons, settings sheet, sheets, small helpers.
   Everything is built with DOM calls and textContent (never HTML strings from data). */
(function () {
  "use strict";
  var NS = "http://www.w3.org/2000/svg";
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function ic(name, cls) {
    var s = document.createElementNS(NS, "svg"); s.setAttribute("class", "ic" + (cls ? " " + cls : "")); s.setAttribute("aria-hidden", "true");
    var u = document.createElementNS(NS, "use"); u.setAttribute("href", "#i-" + name); s.appendChild(u); return s;
  }
  /* Pictures from our own server can fail while the picture site is busy: retry quietly twice, then show "Tap to retry". */
  function imgRetry(img, holder, onFail) {
    var base = img.getAttribute("src"), tries = 0, failed = false;
    img.addEventListener("error", function () {
      if (tries < 2) { tries++; setTimeout(function () { img.src = base + "?r=" + tries; }, 1200 * tries); return; }
      failed = true; holder.classList.add("failed"); if (onFail) onFail();
    });
    img.addEventListener("load", function () { failed = false; holder.classList.remove("failed"); });
    holder.addEventListener("click", function (e) {
      if (!failed) return;
      e.stopImmediatePropagation(); e.preventDefault(); tries = 0; failed = false; holder.classList.remove("failed"); img.src = base + "?r=x" + Date.now();
    }, true);
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function api(method, path, body, csrf) {
    var o = { method: method, credentials: "same-origin", headers: {} };
    if (csrf) o.headers["X-CSRF"] = csrf;
    if (body) { o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(body); }
    return fetch(path, o).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || "Request failed"); e.status = r.status; throw e; }
        return j;
      });
    });
  }
  function safeUrl(u) { return typeof u === "string" && (/^https:\/\//i.test(u) || /^\/img\/[\w-]+\/(prev|small|large)$/.test(u)) ? u : ""; }
  function ago(sec) {
    var t = Number(sec) * 1000; if (!t) return "";
    var s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return "just now"; var m = s / 60; if (m < 60) return Math.floor(m) + " min ago";
    var h = m / 60; if (h < 24) return Math.floor(h) + " hr" + (Math.floor(h) > 1 ? "s" : "") + " ago";
    var d = h / 24; if (d < 30) return Math.floor(d) + " day" + (Math.floor(d) > 1 ? "s" : "") + " ago";
    var mo = d / 30; if (mo < 12) return Math.floor(mo) + " mo ago"; return Math.floor(d / 365) + " yr ago";
  }

  /* ---------- sheets ---------- */
  var openSheet = null, opener = null;
  function openS(id) {
    var s = $(id); if (!s) return; closeS();
    opener = document.activeElement; openSheet = s; $("scrim").hidden = false; s.hidden = false;
    var f = s.querySelector("[data-close]"); if (f) f.focus();
  }
  function closeS() {
    if (!openSheet) return; openSheet.hidden = true; $("scrim").hidden = true; openSheet = null;
    if (opener && opener.focus) opener.focus(); opener = null;
  }
  document.addEventListener("click", function (e) {
    var o = e.target.closest("[data-open]"); if (o) { e.preventDefault(); openS(o.dataset.open); return; }
    if (e.target.closest("[data-close]") || e.target === $("scrim")) closeS();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeS();
    if (e.key === "Tab" && openSheet) {
      var f = openSheet.querySelectorAll("button,a[href],input,select"); if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  /* ---------- theme buttons (header pill and settings sheet) ---------- */
  function paintTheme() {
    if (!window.SDTheme) return; var t = window.SDTheme.get();
    document.querySelectorAll("[data-theme-set]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.themeSet === t.theme)); });
    document.querySelectorAll("[data-palette]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.palette === t.palette)); });
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-theme-set]"); if (b && window.SDTheme) { window.SDTheme.setTheme(b.dataset.themeSet); return; }
    var p = e.target.closest("[data-palette]"); if (p && window.SDTheme) window.SDTheme.setPalette(p.dataset.palette);
  });
  document.addEventListener("sd-theme", paintTheme); paintTheme();

  /* ---------- tool switches (same key the library uses) ---------- */
  var TOOLS = [["notes", "Notes"], ["cards", "Flashcards"], ["timer", "Timer"], ["units", "Units"], ["formulas", "Formulas"], ["grades", "Grades"]];
  var box = $("toolSwitches");
  if (box) {
    var hidden = []; try { hidden = JSON.parse(lsGet("studydesk_hidden_tools") || "[]"); } catch (e) {} if (!Array.isArray(hidden)) hidden = [];
    TOOLS.forEach(function (t) {
      var row = el("div", "sw"), id = "tool-" + t[0], lab = el("label", "", t[1]), cb = el("input"); lab.htmlFor = id; cb.type = "checkbox"; cb.id = id; cb.checked = hidden.indexOf(t[0]) < 0;
      cb.addEventListener("change", function () {
        hidden = hidden.filter(function (k) { return k !== t[0]; }); if (!cb.checked) hidden.push(t[0]); lsSet("studydesk_hidden_tools", JSON.stringify(hidden));
      });
      row.append(lab, cb); box.append(row);
    });
  }

  /* ---------- who is logged in (only matters when LOGIN_ENABLED=1) ---------- */
  var me = api("GET", "/api/me").catch(function () { return {}; });
  me.then(function (m) {
    if (!m.user || !$("acct")) return;
    $("acctLogin").hidden = true; $("acctName").hidden = false; $("acctName").textContent = "Signed in as " + m.user.username; $("logoutBtn").hidden = false;
    $("logoutBtn").addEventListener("click", function () { api("POST", "/api/logout", null, m.csrf).then(function () { location.reload(); }, function () { location.reload(); }); });
  });

  window.SD = {imgRetry: imgRetry,  $: $, el: el, ic: ic, lsGet: lsGet, lsSet: lsSet, api: api, safeUrl: safeUrl, ago: ago, me: me, openSheet: openS, closeSheet: closeS };
})();
