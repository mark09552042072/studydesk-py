/* StudyDesk home page. Builds everything with DOM calls (textContent), never HTML strings from data. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  /* Where things live. The search page and the workspace are separate pages. */
  var SEARCH_URL = "/search", WORKSPACE_URL = "/";
  var PROJECT_KEY = "studydesk_v2", RECENT_KEY = "studydesk_recent";

  var ICON = {
    search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    doc: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
    moon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>',
    sun: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
  };
  function icon(name) { var s = el("span"); s.style.display = "inline-flex"; s.innerHTML = ICON[name]; return s.firstChild; }  /* static markup only */

  $("yr").textContent = new Date().getFullYear();

  /* ---------- theme ---------- */
  function paintTheme() {
    var t = window.SDTheme.get();
    $("modeBtn").innerHTML = t.theme === "dark" ? ICON.sun : ICON.moon;
    document.querySelectorAll("#palMenu [data-palette]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.palette === t.palette)); });
  }
  $("modeBtn").addEventListener("click", function () { window.SDTheme.toggle(); });
  document.querySelectorAll("#palMenu [data-palette]").forEach(function (b) { b.addEventListener("click", function () { window.SDTheme.setPalette(b.dataset.palette); }); });
  document.addEventListener("sd-theme", paintTheme);
  paintTheme();

  /* ---------- menus ---------- */
  function wireMenu(btn, menu) {
    btn.addEventListener("click", function (e) { e.stopPropagation(); var o = menu.classList.toggle("open"); btn.setAttribute("aria-expanded", String(o)); });
    menu.addEventListener("click", function (e) { e.stopPropagation(); });
    return function close() { menu.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); };
  }
  var closers = [wireMenu($("palBtn"), $("palMenu")), wireMenu($("meBtn"), $("meMenu"))];
  document.addEventListener("click", function () { closers.forEach(function (c) { c(); }); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closers.forEach(function (c) { c(); }); });

  /* ---------- Simple / Advanced (the search page reads the same key) ---------- */
  function readMode() { return lsGet("studydesk_mode") === "adv" ? "adv" : "simple"; }
  function paintMode() {
    var m = readMode();
    document.querySelectorAll(".seg [data-mode]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.mode === m)); });
  }
  document.querySelectorAll(".seg [data-mode]").forEach(function (b) { b.addEventListener("click", function () { lsSet("studydesk_mode", b.dataset.mode); paintMode(); }); });
  paintMode();

  /* ---------- Articles / Images tab ---------- */
  var tab = lsGet("studydesk_tab") === "images" ? "images" : "articles";
  function paintTab() {
    $("tArt").setAttribute("aria-pressed", String(tab === "articles")); $("tImg").setAttribute("aria-pressed", String(tab === "images"));
    $("q").placeholder = tab === "images" ? "Search free-to-use images…" : "Search papers or topics…";
  }
  function setTab(t) { tab = t; lsSet("studydesk_tab", t); paintTab(); }
  $("tArt").addEventListener("click", function () { setTab("articles"); });
  $("tImg").addEventListener("click", function () { setTab("images"); });
  paintTab();

  function searchHref(q, t) { return SEARCH_URL + "?q=" + encodeURIComponent(q) + "&tab=" + (t || tab); }
  $("sform").addEventListener("submit", function (e) {
    e.preventDefault(); var v = $("q").value.trim();
    if (!v) { $("q").focus(); return; }
    location.href = searchHref(v);
  });
  document.querySelectorAll(".chip[data-q]").forEach(function (c) { c.addEventListener("click", function (e) { e.preventDefault(); location.href = searchHref(c.dataset.q); }); });
  $("fGuide").addEventListener("click", function () { $("guide").open = true; });

  /* ---------- helpers ---------- */
  function ago(sec) {
    var t = Number(sec) * 1000; if (!t) return "";
    var s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return "just now"; var m = s / 60; if (m < 60) return Math.floor(m) + " min ago";
    var h = m / 60; if (h < 24) return Math.floor(h) + " hr" + (Math.floor(h) > 1 ? "s" : "") + " ago";
    var d = h / 24; if (d < 30) return Math.floor(d) + " day" + (Math.floor(d) > 1 ? "s" : "") + " ago";
    var mo = d / 30; if (mo < 12) return Math.floor(mo) + " mo ago"; return Math.floor(d / 365) + " yr ago";
  }
  function safeUrl(u) { return typeof u === "string" && /^https:\/\//i.test(u) ? u : ""; }
  function row(href, ic, text, when, external) {
    var a = el("a", "row"); a.href = href; if (external) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
    a.append(icon(ic), el("span", "t", text)); if (when) a.append(el("span", "d", when)); return a;
  }
  function fill(box, nodes, emptyText) {
    box.replaceChildren(); if (!nodes.length) { box.append(el("p", "empty", emptyText)); return; } nodes.forEach(function (n) { box.append(n); });
  }
  function api(method, path, body, csrf) {
    var o = { method: method, credentials: "same-origin", headers: {} };
    if (csrf) o.headers["X-CSRF"] = csrf;
    if (body) { o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(body); }
    return fetch(path, o).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || "Request failed"); e.status = r.status; throw e; } return j; }); });
  }

  /* ---------- rendering of the three "continue" cards ---------- */
  function renderRecent(list) {
    var seen = {}, out = [];
    list.forEach(function (r) { var q = String(r.query || "").trim(), k = q.toLowerCase(); if (!q || seen[k] || out.length >= 3) return; seen[k] = 1; out.push(r); });
    fill($("recent"), out.map(function (r) { return row(searchHref(r.query, "articles"), "search", r.query, ago(r.at)); }), "No searches yet. Try one above.");
  }
  function renderPins(project) {
    var papers = (project && project.papers || []).slice().reverse().slice(0, 3);
    fill($("pinPapers"), papers.map(function (p) { return row(safeUrl(p.url) || safeUrl(p.pdf) || WORKSPACE_URL, "doc", p.title, p.year || "", !!(safeUrl(p.url) || safeUrl(p.pdf))); }), "Nothing pinned yet. Pin a paper from your search results.");
    var images = (project && project.images || []).slice().reverse().slice(0, 4), box = $("pinImages");
    if (!images.length) { fill(box, [], "No images pinned yet. Pin one from the Images tab."); }
    else {
      var grid = el("div", "thumbs");
      images.forEach(function (im) {
        var a = el("a", "thumb"); a.href = safeUrl(im.page) || safeUrl(im.full) || WORKSPACE_URL; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = im.title || "";
        var img = el("img"); img.src = safeUrl(im.thumb); img.alt = im.title || "Pinned image"; img.loading = "lazy"; img.referrerPolicy = "no-referrer";
        a.append(img); if (im.lc && im.lc !== "other") a.append(el("span", "", String(im.lc).toUpperCase()));
        grid.append(a);
      });
      box.replaceChildren(grid);
    }
    $("nPapers").textContent = (project && project.papers || []).length; $("nImages").textContent = (project && project.images || []).length;
    $("stats").hidden = false;
    if (project && project.name) $("statNote").textContent = "Counted from your project “" + project.name + "”. Sources: OpenAlex, Crossref, Wikimedia Commons, NASA.";
  }

  /* ---------- guest data (this browser) ---------- */
  function guestProject() {
    try { var o = JSON.parse(lsGet(PROJECT_KEY) || "null"); if (o && o.projects && o.cur && o.projects[o.cur]) return o.projects[o.cur]; } catch (e) {}
    return null;
  }
  function guestRecent() { try { var a = JSON.parse(lsGet(RECENT_KEY) || "[]"); return Array.isArray(a) ? a.filter(function (x) { return x && typeof x.query === "string"; }) : []; } catch (e) { return []; } }

  function showGuest() {
    $("loginBtn").hidden = false; $("meWrap").hidden = true;
    if (lsGet("studydesk_guest_note") !== "closed") $("gwrap").hidden = false;
    $("gclose").addEventListener("click", function () { $("gwrap").hidden = true; lsSet("studydesk_guest_note", "closed"); });
    renderRecent(guestRecent()); renderPins(guestProject());
  }
  function showUser(user, csrf) {
    $("loginBtn").hidden = true; $("meWrap").hidden = false;
    $("meBtn").textContent = (user.username || "?").charAt(0).toUpperCase(); $("meName").textContent = user.username;
    $("logoutBtn").addEventListener("click", function () { api("POST", "/api/logout", null, csrf).then(function () { location.reload(); }, function () { location.reload(); }); });
    api("GET", "/api/history").then(function (j) { renderRecent((j.history || []).map(function (h) { return { query: h.query, at: h.created_at }; })); }, function () { $("recent").replaceChildren(el("p", "empty", "Could not load your searches.")); });
    api("GET", "/api/projects").then(function (j) {
      var list = (j.projects || []).slice().sort(function (a, b) { return (b.updated_at || 0) - (a.updated_at || 0); });
      if (!list.length) { renderPins(null); return; }
      return api("GET", "/api/projects/" + encodeURIComponent(list[0].id)).then(renderPins);
    }).catch(function () { $("pinPapers").replaceChildren(el("p", "empty", "Could not load your pins.")); $("pinImages").replaceChildren(el("p", "empty", "Could not load your pins.")); });
  }

  api("GET", "/api/me").then(function (m) { if (m.user) showUser(m.user, m.csrf); else showGuest(); }, showGuest);

  /* ---------- news ---------- */
  api("GET", "/api/news").then(function (j) {
    var n = (j.news || [])[0]; if (!n || !n.title) return;
    $("newsTitle").textContent = n.title; $("newsBanner").hidden = false;
  }, function () {});
})();
