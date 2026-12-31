/* StudyDesk home page. Uses helpers from ui.js. */
(function () {
  "use strict";
  var SD = window.SD, $ = SD.$, el = SD.el, ic = SD.ic;
  var SEARCH_URL = "/search", WORKSPACE_URL = "/workspace";
  var PROJECT_KEY = "studydesk_v2", RECENT_KEY = "studydesk_recent";
  $("yr").textContent = new Date().getFullYear();

  /* Simple / Advanced (the search page reads the same key) */
  function readMode() { return SD.lsGet("studydesk_mode") === "adv" ? "adv" : "simple"; }
  function paintMode() { var m = readMode(); document.querySelectorAll(".seg [data-mode]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.mode === m)); }); }
  document.querySelectorAll(".seg [data-mode]").forEach(function (b) { b.addEventListener("click", function () { SD.lsSet("studydesk_mode", b.dataset.mode); paintMode(); }); });
  paintMode();

  /* Articles / Images */
  var tab = SD.lsGet("studydesk_tab") === "images" ? "images" : "articles";
  function paintTab() {
    $("tArt").setAttribute("aria-pressed", String(tab === "articles")); $("tImg").setAttribute("aria-pressed", String(tab === "images"));
    $("q").placeholder = tab === "images" ? "Search free-to-use images…" : "Search for articles, images…";
  }
  function setTab(t) { tab = t; SD.lsSet("studydesk_tab", t); paintTab(); }
  $("tArt").addEventListener("click", function () { setTab("articles"); });
  $("tImg").addEventListener("click", function () { setTab("images"); });
  paintTab();

  function searchHref(q, t) { return SEARCH_URL + "?q=" + encodeURIComponent(q) + "&tab=" + (t || tab); }
  $("sform").addEventListener("submit", function (e) {
    e.preventDefault(); var v = $("q").value.trim();
    if (!v) { $("q").focus(); return; }
    location.href = searchHref(v);
  });
  $("guide").addEventListener("toggle", function () {});

  /* ---------- the three "continue" blocks ---------- */
  function fill(box, nodes, emptyText) { box.replaceChildren(); if (!nodes.length) { box.append(el("p", "empty", emptyText)); return; } nodes.forEach(function (n) { box.append(n); }); }

  function recentRow(r, removable) {
    var row = el("div", "rrow"), a = el("a"); a.href = searchHref(r.query, "articles");
    a.append(ic("search"), el("span", "", r.query)); row.append(a);
    if (removable) {
      var x = el("button", "rm"); x.type = "button"; x.setAttribute("aria-label", "Remove " + r.query + " from recent searches"); x.append(ic("x"));
      x.addEventListener("click", function () { removeRecent(r.query); }); row.append(x);
    } else if (r.at) row.append(el("span", "when", SD.ago(r.at)));
    return row;
  }
  function guestRecent() { try { var a = JSON.parse(SD.lsGet(RECENT_KEY) || "[]"); return Array.isArray(a) ? a.filter(function (x) { return x && typeof x.query === "string"; }) : []; } catch (e) { return []; } }
  function removeRecent(q) {
    var k = q.toLowerCase(); SD.lsSet(RECENT_KEY, JSON.stringify(guestRecent().filter(function (x) { return x.query.trim().toLowerCase() !== k; })));
    renderRecent(guestRecent(), true);
  }
  function renderRecent(list, removable) {
    var seen = {}, out = [];
    list.forEach(function (r) { var q = String(r.query || "").trim(), k = q.toLowerCase(); if (!q || seen[k] || out.length >= 3) return; seen[k] = 1; out.push({ query: q, at: r.at }); });
    fill($("recent"), out.map(function (r) { return recentRow(r, removable); }), "No searches yet. Try one above.");
  }

  function paperCard(p) {
    var href = SD.safeUrl(p.url) || SD.safeUrl(p.pdf) || WORKSPACE_URL, ext = href !== WORKSPACE_URL;
    var a = el("a", "pcard"); a.href = href; if (ext) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
    var t = el("span", "pt"), b = el("b", "", p.title), meta = [p.year, p.venue].filter(Boolean).join(" • ");
    t.append(b); if (meta) t.append(el("small", "", meta));
    var pn = el("span", "pn"); pn.append(ic("pin"));
    a.append(ic("doc"), t, pn); return a;
  }
  function renderPins(project) {
    var papers = (project && project.papers || []).slice().reverse().slice(0, 3);
    fill($("pinPapers"), papers.map(paperCard), "Nothing pinned yet. Pin a paper from your search results.");
    var images = (project && project.images || []).slice().reverse().slice(0, 3), box = $("pinImages");
    if (!images.length) fill(box, [], "No images pinned yet. Pin one from the Images tab.");
    else {
      var grid = el("div", "thumbs");
      images.forEach(function (im) {
        var a = el("a", "thumb"); a.href = SD.safeUrl(im.page) || SD.safeUrl(im.full) || WORKSPACE_URL; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = im.title || "";
        var img = el("img"); img.src = SD.safeUrl(im.thumb); img.alt = im.title || "Pinned image"; img.loading = "lazy"; img.referrerPolicy = "no-referrer";
        a.append(img); if (im.lc && im.lc !== "other") a.append(el("span", "", String(im.lc).toUpperCase())); grid.append(a);
      });
      box.replaceChildren(grid);
    }
    $("nPapers").textContent = (project && project.papers || []).length; $("nImages").textContent = (project && project.images || []).length;
    $("stats").hidden = false;
    if (project && project.name) $("statNote").textContent = "Counted from your project “" + project.name + "”. Sources: OpenAlex, arXiv, Crossref, Pixabay, Openverse, NASA.";
  }

  function guestProject() {
    try { var o = JSON.parse(SD.lsGet(PROJECT_KEY) || "null"); if (o && o.projects && o.cur && o.projects[o.cur]) return o.projects[o.cur]; } catch (e) {}
    return null;
  }

  SD.me.then(function (m) {
    if (!m.user) { renderRecent(guestRecent(), true); renderPins(guestProject()); return; }
    SD.api("GET", "/api/history").then(function (j) { renderRecent((j.history || []).map(function (h) { return { query: h.query, at: h.created_at }; }), false); },
      function () { $("recent").replaceChildren(el("p", "empty", "Could not load your searches.")); });
    SD.api("GET", "/api/projects").then(function (j) {
      var list = (j.projects || []).slice().sort(function (a, b) { return (b.updated_at || 0) - (a.updated_at || 0); });
      if (!list.length) { renderPins(null); return; }
      return SD.api("GET", "/api/projects/" + encodeURIComponent(list[0].id)).then(renderPins);
    }).catch(function () { $("pinPapers").replaceChildren(el("p", "empty", "Could not load your pins.")); $("pinImages").replaceChildren(el("p", "empty", "Could not load your pins.")); });
  });

  SD.api("GET", "/api/news").then(function (j) {
    var n = (j.news || [])[0]; if (!n || !n.title) return;
    $("newsTitle").textContent = n.title; $("newsBanner").hidden = false;
  }, function () {});
})();
