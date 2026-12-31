/* StudyDesk search page: Articles and Images, filters, preview sheets, pin and cite.
   All filters are listed in PAPER_FILTERS / IMAGE_FILTERS below: add a line there to add a filter. */
(function () {
  "use strict";
  var SD = window.SD, $ = SD.$, el = SD.el, ic = SD.ic, Cite = window.SDCite;
  var KEY = "studydesk_v2", RECENT_KEY = "studydesk_recent", YEAR = new Date().getFullYear();

  /* ---------------- filter lists (edit here to add filters) ---------------- */
  var PAPER_FILTERS = [   // mode "simple" = chip bar (both modes); "adv" = "More filters" sheet (Advanced only)
    { key: "date", mode: "simple", type: "select", options: [["", "Any date"], ["1", "Past year"], ["5", "Past 5 years"], ["10", "Past 10 years"]] },
    { key: "sort", mode: "simple", type: "select", options: [["", "Sort: Best match"], ["recent", "Sort: Newest"], ["cited", "Sort: Most cited"]] },
    { key: "kind", mode: "simple", type: "select", options: [["", "Type: All"], ["journal", "Type: Journal article"], ["review", "Type: Review"]] },
    { key: "oa", mode: "simple", type: "toggle", label: "Free to read only" },
    { key: "where", mode: "adv", type: "select", label: "Search in", options: [["", "Title and abstract"], ["title", "Title only"], ["abstract", "Abstract only"], ["fulltext", "Inside the paper (full text)"]] },
    { key: "from", mode: "adv", type: "year", label: "Year from" },
    { key: "to", mode: "adv", type: "year", label: "Year to" },
    { key: "sources", mode: "adv", type: "checks", label: "Sources", options: [["openalex", "OpenAlex"], ["arxiv", "arXiv"], ["crossref", "Crossref"]] },
    { key: "country", mode: "adv", type: "toggle", label: "Philippines-related papers", hint: "Papers by Philippine authors or about the Philippines.", on: "PH" }
  ];
  var IMAGE_FILTERS = [   // one choice per row; tap again to clear.  server: sent to the search; search: adds words to the search; otherwise filters the shown list
    { key: "src", label: "Source", icon: "globe", server: true, options: [["pixabay", "Pixabay"], ["openverse", "Openverse"], ["nasa", "NASA"]] },
    { key: "type", label: "Type", icon: "image", server: true, options: [["photo", "Photo"], ["illustration", "Illustration"], ["vector", "Vector"]] },
    { key: "ori", label: "Orientation", icon: "grid", server: true, options: [["horizontal", "Landscape"], ["vertical", "Portrait"]] },
    { key: "lic", label: "License", icon: "copyright", options: [["PD", "Public domain"], ["BY", "CC BY"], ["BY-SA", "CC BY-SA"], ["PIX", "Pixabay license"]] },
    { key: "cat", label: "Topic", icon: "book", server: true, options: [["science", "Science"], ["education", "Education"], ["nature", "Nature"], ["animals", "Animals"], ["places", "Places"], ["health", "Health"], ["computer", "Computer"]] },
    { key: "kind", label: "Kind", icon: "chart", search: true, options: [["diagram", "Diagram"], ["map", "Map"], ["chart graph", "Chart"], ["anatomy", "Anatomy"]] }
  ];

  /* ---------------- state ---------------- */
  var params = new URLSearchParams(location.search);
  var state = { q: (params.get("q") || "").trim(), tab: params.get("tab") === "images" ? "images" : "articles", mode: SD.lsGet("studydesk_mode") === "adv" ? "adv" : "simple" };
  var pf = {}, imf = {}, page = 1, ipage = 1, seqP = 0, seqI = 0, papers = [], images = [], loadedP = "", loadedI = "";
  var stored = SD.lsGet("studydesk_tab"); if (!params.get("tab") && stored === "images") state.tab = "images";

  /* ---------------- helpers ---------------- */
  function status(id, msg, kind) { var e = $(id); e.hidden = !msg; e.textContent = msg || ""; e.className = "status" + (kind ? " " + kind : ""); }
  var norm = function (t) { return String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); };
  function typeName(t) { t = String(t || "").toLowerCase(); if (/preprint|posted-content/.test(t)) return "Preprint"; if (t === "review") return "Review"; if (/book/.test(t)) return "Book chapter"; if (/article|journal|proceedings/.test(t)) return "Journal article"; return t ? t.replace(/-/g, " ") : ""; }
  function authorLine(p, n) { var a = p.authors || []; if (!a.length) return "Unknown author"; var f = function (x) { return (x.given ? x.given[0] + ". " : "") + x.family; }; return a.slice(0, n).map(f).join(", ") + (a.length > n ? " et al." : ""); }
  function snippet(t) { t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > 220 ? t.slice(0, 217).trim() + "…" : t; }
  function copyText(t, btn, doneLabel) {
    function done() { if (!btn) return; var o = btn.dataset.label || btn.textContent; btn.dataset.label = o; btn.textContent = doneLabel || "Copied ✓"; setTimeout(function () { btn.textContent = o; }, 1400); }
    function fb() { var ta = el("textarea"); ta.value = t; ta.setAttribute("readonly", ""); document.body.append(ta); ta.select(); try { document.execCommand("copy"); done(); } catch (e) {} ta.remove(); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, fb); else fb();
  }
  function icLabel(name, text) { var s = el("span"); s.style.display = "contents"; s.append(ic(name), document.createTextNode(text)); return s; }
  function btn(cls, iconName, text) { var b = el("button", cls); b.type = "button"; if (iconName) b.append(ic(iconName)); b.append(document.createTextNode(text)); return b; }

  /* ---------------- pins (same storage the library uses) ---------------- */
  function blank(name) { return { name: name, papers: [], images: [], cards: [], notes: "", share: null }; }
  function guestLoad() {
    try { var o = JSON.parse(SD.lsGet(KEY) || "null"); if (o && o.projects && o.cur && o.projects[o.cur]) return o; } catch (e) {}
    return { cur: "g1", projects: { g1: blank("My first project") }, goal: "" };
  }
  var proj = null, user = null;   // loaded once
  var ready = SD.me.then(function (m) {
    user = m.user || null;
    if (!user) { proj = guestLoad(); return; }
    return SD.api("GET", "/api/projects").then(function (j) {
      var list = (j.projects || []).slice().sort(function (a, b) { return (b.updated_at || 0) - (a.updated_at || 0); });
      return list.length ? SD.api("GET", "/api/projects/" + encodeURIComponent(list[0].id)).then(function (p) { proj = { id: list[0].id, data: p, csrf: m.csrf }; }) : null;
    }).catch(function () { proj = null; });
  });
  function cur() { return user ? (proj && proj.data) : proj.projects[proj.cur]; }
  function persist(section) {
    if (!user) { SD.lsSet(KEY, JSON.stringify(proj)); return Promise.resolve(); }
    var body = {}; body[section] = cur()[section];
    return SD.api("PUT", "/api/projects/" + encodeURIComponent(proj.id), body, proj.csrf);
  }
  var slimPaper = function (p) { return { oa: p.oa, doi: p.doi, title: p.title, authors: p.authors, year: p.year, venue: p.venue, cited: p.cited, abstract: p.abstract, pdf: p.pdf, url: p.url, refs: (p.refs || []).slice(0, 40), related: (p.related || []).slice(0, 40), type: p.type || "", src: p.src }; };
  var samePaper = function (a, b) { return (a.doi && a.doi === b.doi) || norm(a.title) === norm(b.title); };
  var sameImage = function (a, b) { return a.thumb === b.thumb; };
  function pinned(list, item, same) { return !!(cur() && cur()[list].some(function (x) { return same(x, item); })); }
  function togglePin(list, item, same, slim) {
    if (!cur()) return Promise.reject(new Error("Could not load your project."));
    var c = cur();
    if (pinned(list, item, same)) c[list] = c[list].filter(function (x) { return !same(x, item); });
    else c[list].push(slim ? slim(item) : item);
    return persist(list).then(function () { return pinned(list, item, same); });
  }
  function paintPin(b, on) { b.setAttribute("aria-pressed", String(on)); b.replaceChildren(ic("pin"), document.createTextNode(on ? "Pinned ✓" : "Pin")); }
  function wirePin(b, list, item, same, slim) {
    ready.then(function () { paintPin(b, pinned(list, item, same)); });
    b.addEventListener("click", function () {
      ready.then(function () { return togglePin(list, item, same, slim); }).then(function (on) { paintPin(b, on); syncPins(list, item, same, on); }, function (e) { alert(e.message || "Could not save."); });
    });
  }
  var pinButtons = [];
  function syncPins(list, item, same, on) { pinButtons.forEach(function (x) { if (x.list === list && same(x.item, item)) paintPin(x.btn, on); }); }
  function pinButton(list, item, same, slim) { var b = btn("btn", "pin", "Pin"); wirePin(b, list, item, same, slim); pinButtons.push({ btn: b, list: list, item: item }); return b; }

  /* ---------------- filter bar (articles) ---------------- */
  function activeCount() { return PAPER_FILTERS.filter(function (f) { return f.mode === "adv" && (f.type === "checks" ? (pf[f.key] || []).length && (pf[f.key] || []).length < f.options.length : pf[f.key]); }).length; }
  function buildPaperFilters() {
    var bar = $("paperFilters"); bar.replaceChildren();
    PAPER_FILTERS.filter(function (f) { return f.mode === "simple"; }).forEach(function (f) {
      if (f.type === "select") {
        var w = el("label", "csel" + (pf[f.key] ? " on" : "")), s = el("select"); s.setAttribute("aria-label", f.options[0][1]);
        f.options.forEach(function (o) { var op = el("option", "", o[1]); op.value = o[0]; if ((pf[f.key] || "") === o[0]) op.selected = true; s.append(op); });
        s.addEventListener("change", function () { pf[f.key] = s.value; w.classList.toggle("on", !!s.value); runPapers(); });
        w.append(s, ic("chev")); bar.append(w);
      } else if (f.type === "toggle") {
        var b = el("button", "chip"); b.type = "button"; b.setAttribute("aria-pressed", String(!!pf[f.key])); b.append(el("span", "sw2"), document.createTextNode(f.label));
        b.addEventListener("click", function () { pf[f.key] = !pf[f.key]; b.setAttribute("aria-pressed", String(!!pf[f.key])); runPapers(); });
        bar.append(b);
      }
    });
    if (state.mode === "adv") {
      var n = activeCount(), m = el("button", "chip" + (n ? " on" : "")); m.type = "button"; m.append(ic("filter"), document.createTextNode("More filters" + (n ? " (" + n + ")" : "")));
      m.addEventListener("click", function () { buildMoreSheet(); SD.openSheet("moreSheet"); }); bar.append(m);
    }
  }
  function buildMoreSheet() {
    var body = $("moreBody"); body.replaceChildren(); body._get = {}; body._reset = {};
    var years = el("div", "yrs");
    PAPER_FILTERS.filter(function (f) { return f.mode === "adv"; }).forEach(function (f) {
      var wrap = el("div", "fld");
      if (f.type === "select" || f.type === "year") {
        var id = "mf-" + f.key, lab = el("label", "t", f.label); lab.htmlFor = id; var s = el("select"); s.id = id;
        var opts = f.type === "year" ? [["", "Any year"]].concat(Array.from({ length: YEAR - 1899 }, function (_, i) { var y = String(YEAR - i); return [y, y]; })) : f.options;
        opts.forEach(function (o) { var op = el("option", "", o[1]); op.value = o[0]; if ((pf[f.key] || "") === o[0]) op.selected = true; s.append(op); });
        wrap.append(lab, s); body._get[f.key] = function () { return s.value; }; body._reset[f.key] = "";
        (f.type === "year" ? years : body).append(wrap);
        if (f.key === "from") body.append(years);
      } else if (f.type === "toggle") {
        var t = el("div", "tg"), d = el("div"), cb = el("input"); cb.type = "checkbox"; cb.id = "mf-" + f.key; cb.checked = !!pf[f.key];
        var l = el("label", "", ""); l.htmlFor = cb.id; l.append(el("b", "", f.label)); if (f.hint) l.append(el("small", "", f.hint)); d.append(l); t.append(d, cb);
        body.append(t); body._get[f.key] = function () { return cb.checked ? (f.on || true) : ""; }; body._reset[f.key] = "";
      } else if (f.type === "checks") {
        var chosen = pf[f.key] && pf[f.key].length ? pf[f.key] : f.options.map(function (o) { return o[0]; }), boxes = [];
        wrap.append(el("div", "t", f.label));
        f.options.forEach(function (o) {
          var r = el("label", "tg"), cb2 = el("input"); cb2.type = "checkbox"; cb2.value = o[0]; cb2.checked = chosen.indexOf(o[0]) >= 0; boxes.push(cb2);
          var d2 = el("div"); d2.append(el("b", "", o[1])); r.append(d2, cb2); wrap.append(r);
        });
        body.append(wrap);
        body._get[f.key] = function () { var v = boxes.filter(function (x) { return x.checked; }).map(function (x) { return x.value; }); return v.length === boxes.length || !v.length ? [] : v; };
        body._reset[f.key] = [];
      }
    });
  }
  $("applyBtn").addEventListener("click", function () { var g = $("moreBody")._get; Object.keys(g).forEach(function (k) { pf[k] = g[k](); }); SD.closeSheet(); buildPaperFilters(); runPapers(); });
  $("clearBtn").addEventListener("click", function () { var g = $("moreBody")._reset; Object.keys(g).forEach(function (k) { pf[k] = g[k]; }); SD.closeSheet(); buildPaperFilters(); runPapers(); });

  function apiParams() {
    var u = new URLSearchParams(), n = parseInt(pf.date, 10);
    u.set("q", state.q);
    if (pf.from || pf.to) { if (pf.from) u.set("from", pf.from); if (pf.to) u.set("to", pf.to); }
    else if (n) u.set("from", String(YEAR - n));
    ["sort", "kind", "where", "country"].forEach(function (k) { if (pf[k]) u.set(k, pf[k]); });
    if (pf.sources && pf.sources.length) u.set("sources", pf.sources.join(","));
    if (pf.oa) u.set("oa", "1");
    return u;
  }

  /* ---------------- article results ---------------- */
  function matchBadge(p) {
    if (!p.match || !p.match.label) return null;
    var b = el("span", "badge match " + (p.match.level || "")); b.append(ic(p.match.level === "strong" ? "check" : "search"), document.createTextNode(p.match.label));
    if (p.match.reason) b.title = p.match.reason; return b;
  }
  function paperCard(p) {
    var card = el("article", "pc"), tile = el("div", "tile"); tile.append(ic("doc"));
    var head = el("div"), h = el("h3", "", p.title); head.append(h, el("div", "meta", authorLine(p, 3) + (p.year ? " (" + p.year + ")" : "") + (p.venue ? " • " + p.venue : "")));
    var bd = el("div", "bd");
    if (p.pdf) { var o = el("span", "badge good"); o.append(ic("unlock"), document.createTextNode("Open access")); bd.append(o); }
    var tn = typeName(p.type); if (tn) { var tb = el("span", "badge"); tb.append(ic("doc"), document.createTextNode(tn)); bd.append(tb); }
    var cb = el("span", "badge"); cb.append(ic("chart"), document.createTextNode((p.cited || 0).toLocaleString() + " citations")); bd.append(cb);
    var mb = matchBadge(p); if (mb) bd.append(mb);
    head.append(bd); card.append(tile, head);
    if (p.match && p.match.level !== "strong" && (p.missing || []).length) card.append(el("p", "why", "Missing: " + p.missing.join(", ")));
    else if (p.via) card.append(el("p", "why", "Matched through a similar word: " + p.via));
    if (p.abstract) card.append(el("p", "snip", snippet(p.abstract)));
    var acts = el("div", "acts"), pv = btn("btn", "eye", "Preview"), ct = btn("btn", "quote", "Cite");
    pv.addEventListener("click", function () { openPaper(p, false); }); ct.addEventListener("click", function () { openPaper(p, true); });
    acts.append(pv, pinButton("papers", p, samePaper, slimPaper), ct); card.append(acts); return card;
  }
  function renderPapers() {
    var box = $("paperList"); box.replaceChildren();
    if (!papers.length) { if (loadedP) box.append(el("p", "empty", "No papers found. Try fewer filters or different words.")); return; }
    papers.forEach(function (p) { box.append(paperCard(p)); });
  }
  function runPapers(more) {
    if (state.q.length < 2) { status("pStatus", ""); $("count").textContent = ""; $("paperList").replaceChildren(); $("moreBtn").hidden = true; return; }
    if (!more) { page = 1; papers = []; $("paperList").replaceChildren(); $("count").textContent = ""; }
    var my = ++seqP, u = apiParams(); if (page > 1) u.set("page", String(page));
    status("pStatus", more ? "Loading more…" : "Searching…"); $("moreBtn").hidden = true;
    SD.api("GET", "/api/search/papers?" + u.toString()).then(function (d) {
      if (my !== seqP) return; loadedP = state.q;
      var have = {}; papers.forEach(function (p) { have[(p.doi || "") + "|" + norm(p.title)] = 1; });
      (d.papers || []).forEach(function (p) { var k = (p.doi || "") + "|" + norm(p.title); if (!have[k]) { have[k] = 1; papers.push(p); } });
      var notes = (d.notes || []).map(function (x) { return x.replace(/[.]$/, ""); }).concat((d.info || []).map(function (x) { return x.replace(/[.]$/, ""); }));
      status("pStatus", notes.length ? notes.join(". ") + "." : "", (d.notes || []).length ? (papers.length ? "warn" : "err") : "warn");
      $("count").textContent = papers.length ? (d.count ? "About " + d.count.toLocaleString() + " results from " : "Results from ") + (d.sources || []).join(" + ") : "";
      renderPapers(); $("moreBtn").hidden = !d.more || !papers.length;
      var dm = $("didYou"); dm.hidden = true; dm.replaceChildren();
      if (d.did_you_mean && page === 1) { dm.hidden = false; dm.append(document.createTextNode("Did you mean "), (function () { var a = el("button", "linkbtn", d.did_you_mean); a.type = "button"; a.addEventListener("click", function () { $("q").value = d.did_you_mean; $("sform").requestSubmit(); }); return a; })(), document.createTextNode("?")); }
      if (d.relaxed && page === 1) status("pStatus", (document.getElementById("pStatus").textContent + " Few exact matches, so some results have only some of your words.").trim(), "warn");
    }, function (e) { if (my !== seqP) return; status("pStatus", e.message || "Search failed.", "err"); });
  }
  $("moreBtn").addEventListener("click", function () { page++; runPapers(true); });
  $("imgMore").addEventListener("click", function () { ipage++; runImages(true); });

  /* ---------------- paper preview sheet ---------------- */
  var CITE_STYLES = [["apa", "APA"], ["mla", "MLA"], ["chicago", "Chicago"], ["bib", "BibTeX"]];
  function openPaper(p, focusCite) {
    var body = $("paperSheetBody"); body.replaceChildren();
    var pv = el("div", "pv"), tile = el("div", "tile"); tile.append(ic("doc"));
    var info = el("div"); info.append(el("h3", "", p.title), el("div", "meta", authorLine(p, 4) + (p.year ? " (" + p.year + ")" : "") + (p.venue ? " • " + p.venue : "")));
    var bd = el("div", "bd");
    if (p.pdf) { var o = el("span", "badge good"); o.append(ic("unlock"), document.createTextNode("Open access")); bd.append(o); }
    var tn = typeName(p.type); if (tn) { var tb = el("span", "badge"); tb.append(ic("doc"), document.createTextNode(tn)); bd.append(tb); }
    var cb = el("span", "badge"); cb.append(ic("chart"), document.createTextNode((p.cited || 0).toLocaleString() + " citations")); bd.append(cb);
    var mb = matchBadge(p); if (mb) bd.append(mb);
    if (p.src) bd.append(el("span", "badge", p.src));
    info.append(bd); pv.append(tile, info); body.append(pv);
    if (p.match && p.match.reason) body.append(el("p", "why", p.match.reason));
    body.append(el("h3", "", "Abstract")); body.append(el("div", "abs", p.abstract || "No abstract is shown here: the source did not send one, or it does not allow us to show it. Open the source to read the paper."));
    var style = "apa", box = el("div", "citebox"), row = el("div", "row3"), styles = el("div", "styles");
    styles.setAttribute("role", "group"); styles.setAttribute("aria-label", "Citation style");
    function draw() { box.textContent = Cite.cite(p, style); Array.prototype.forEach.call(styles.children, function (b) { b.setAttribute("aria-pressed", String(b.dataset.s === style)); }); }
    CITE_STYLES.forEach(function (s) { var b = el("button", "", s[1]); b.type = "button"; b.dataset.s = s[0]; b.addEventListener("click", function () { style = s[0]; draw(); }); styles.append(b); });
    var src = SD.safeUrl(p.url) || SD.safeUrl(p.pdf), open = el("a", "btn"); open.append(ic("ext"), document.createTextNode("Open source")); if (src) { open.href = src; open.target = "_blank"; open.rel = "noopener noreferrer"; } else { open.setAttribute("aria-disabled", "true"); open.hidden = true; }
    row.append(pinButton("papers", p, samePaper, slimPaper), styles, open); body.append(row, box);
    var cite = el("button", "btn primary block", "Cite"); cite.type = "button"; cite.addEventListener("click", function () { copyText(box.textContent, cite, "Copied ✓"); });
    body.append(cite, el("p", "note mt", "Built automatically from the paper's data. Check names, capitals and your style guide before you submit."));
    draw(); SD.openSheet("paperSheet"); if (focusCite) cite.focus();
  }

  /* ---------------- images ---------------- */
  function oriOf(im) { if (!im.w || !im.h) return ""; var r = im.w / im.h; return r > 1.05 ? "land" : r < 0.95 ? "port" : "sq"; }
  function licName(im) { return im.lc === "PD" ? "Public domain" : im.lc === "PIX" ? "Pixabay license" : im.lc === "other" ? (im.license || "Other license") : "CC " + im.lc; }
  function buildImageFilters() {
    var box = $("imgFilters"); box.replaceChildren();
    IMAGE_FILTERS.forEach(function (f) {
      var row = el("div", "irow"), lab = el("span", "lab"); lab.append(ic(f.icon), document.createTextNode(f.label)); row.append(lab);
      f.options.forEach(function (o) {
        var c = el("button", "chip", o[1]); c.type = "button"; c.setAttribute("aria-pressed", String(imf[f.key] === o[0]));
        c.addEventListener("click", function () {
          imf[f.key] = imf[f.key] === o[0] ? "" : o[0];
          Array.prototype.forEach.call(row.querySelectorAll(".chip"), function (x) { x.setAttribute("aria-pressed", String(x === c && !!imf[f.key])); });
          if (f.search || f.server) runImages(); else renderImages();
        });
        row.append(c);
      });
      box.append(row);
    });
  }
  function imageCard(im) {
    var c = el("div", "ic-card"), ph = el("button", "ph"); ph.type = "button"; ph.setAttribute("aria-label", "Preview " + im.title);
    var img = el("img"); img.src = SD.safeUrl(im.thumb); img.alt = im.title; img.loading = "lazy"; img.referrerPolicy = "no-referrer";
    img.addEventListener("load", function () { if (!im.w) { im.w = img.naturalWidth; im.h = img.naturalHeight; if (imf.ori) renderImages(); } });
    var lb = el("span", "lb"); lb.append(ic("copyright"), document.createTextNode(im.lc === "other" ? "License" : im.lc === "PIX" ? "Pixabay" : im.lc)); ph.append(img, lb); if (/^\/img\//.test(im.thumb)) SD.imgRetry(img, ph);
    ph.addEventListener("click", function () { openImage(im); });
    c.append(ph, el("b", "", im.title), el("small", "", (im.creator && im.creator !== "Unknown" ? "Photo: " + im.creator : "Credit: " + im.src)), pinButton("images", im, sameImage, null));
    return c;
  }
  function renderImages() {
    var grid = $("imgGrid"); grid.replaceChildren();
    var list = images.filter(function (im) {
      if (imf.lic && im.lc !== imf.lic) return false;
      if (imf.ori) { var o = oriOf(im); if (o && o !== imf.ori) return false; }
      return true;
    });
    $("imgCount").textContent = images.length ? "Showing " + list.length + " of " + images.length + " pictures from Pixabay, Openverse and NASA" : "";
    if (!list.length) { if (loadedI) grid.append(el("p", "empty", images.length ? "No images match these filters." : "No images found. Try different words.")); return; }
    list.forEach(function (im) { grid.append(imageCard(im)); });
  }
  function runImages(more) {
    if (state.q.length < 2) { status("iStatus", ""); $("imgGrid").replaceChildren(); $("imgCount").textContent = ""; $("imgMore").hidden = true; return; }
    if (!more) { ipage = 1; images = []; $("imgGrid").replaceChildren(); }
    var my = ++seqI, q = (state.q + " " + (imf.kind || "")).trim(), u = new URLSearchParams({ q: q });
    IMAGE_FILTERS.forEach(function (f) { if (f.server && imf[f.key]) u.set(f.key, imf[f.key]); });
    if (ipage > 1) u.set("page", String(ipage));
    status("iStatus", more ? "Loading more…" : "Searching pictures…"); $("imgMore").hidden = true;
    SD.api("GET", "/api/search/images?" + u.toString()).then(function (d) {
      if (my !== seqI) return; loadedI = state.q;
      var have = {}; images.forEach(function (x) { have[x.thumb] = 1; });
      (d.images || []).forEach(function (x) { if (!have[x.thumb]) { have[x.thumb] = 1; images.push(x); } });
      var notes = (d.notes || []).concat(d.info || []).map(function (x) { return x.replace(/[.]$/, ""); });
      status("iStatus", notes.length ? notes.join(". ") + "." : "", (d.notes || []).length ? (images.length ? "warn" : "err") : "warn");
      $("imgMore").hidden = !d.more || !images.length;
      renderImages();
    }, function (e) { if (my !== seqI) return; status("iStatus", e.message || "Search failed.", "err"); });
  }
  function openImage(im) {
    var body = $("imageSheetBody"); body.replaceChildren();
    var img = el("img", "simg"); img.src = SD.safeUrl(im.full) || SD.safeUrl(im.thumb); img.alt = im.title; img.referrerPolicy = "no-referrer";
    img.addEventListener("error", function () { img.src = SD.safeUrl(im.thumb); }, { once: true });
    var bd = el("div", "bd"), lic = el("span", "badge good"); lic.append(ic("copyright"), document.createTextNode(licName(im))); bd.append(lic, el("span", "badge", im.src));
    var credit = Cite.attribution(im), box = el("div", "citebox", credit);
    var row = el("div", "row3"), cp = btn("btn", "copy", "Copy credit"), full = el("a", "btn"); full.append(ic("ext"), document.createTextNode("Open full size"));
    var href = SD.safeUrl(im.full) || SD.safeUrl(im.page); if (href) { full.href = href; full.target = "_blank"; full.rel = "noopener noreferrer"; } else full.hidden = true;
    cp.addEventListener("click", function () { copyText(credit, cp, "Copied ✓"); });
    row.append(pinButton("images", im, sameImage, null), cp, full);
    body.append(img, el("h3", "", im.title), el("div", "meta", (im.creator && im.creator !== "Unknown" ? "Photo by " + im.creator : "Credit: " + im.src) + (im.year ? " • " + im.year : "")), bd, box, row);
    if (im.lc === "other") body.append(el("div", "status warn", "This license is not one of the three simple ones. Open the source page and read the terms before you use it."));
    SD.openSheet("imageSheet");
  }

  /* ---------------- page wiring ---------------- */
  function saveRecent(q) {
    var a = []; try { a = JSON.parse(SD.lsGet(RECENT_KEY) || "[]"); } catch (e) {} if (!Array.isArray(a)) a = [];
    a = a.filter(function (x) { return x && typeof x.query === "string" && x.query.toLowerCase() !== q.toLowerCase(); }); a.unshift({ query: q, at: Math.floor(Date.now() / 1000) });
    SD.lsSet(RECENT_KEY, JSON.stringify(a.slice(0, 30)));
  }
  function paintTabs() {
    $("tArt").setAttribute("aria-pressed", String(state.tab === "articles")); $("tImg").setAttribute("aria-pressed", String(state.tab === "images"));
    $("paperUI").hidden = state.tab !== "articles"; $("imageUI").hidden = state.tab !== "images";
  }
  function paintMode() { document.querySelectorAll(".seg [data-mode]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.mode === state.mode)); }); }
  function setUrl() { var u = new URLSearchParams(); if (state.q) u.set("q", state.q); u.set("tab", state.tab); try { history.replaceState(null, "", "?" + u.toString()); } catch (e) {} }
  function setTab(t) {
    state.tab = t; SD.lsSet("studydesk_tab", t); paintTabs(); setUrl();
    if (state.q.length >= 2) { if (t === "images" && loadedI !== state.q) runImages(); if (t === "articles" && loadedP !== state.q) runPapers(); }
  }
  $("tArt").addEventListener("click", function () { setTab("articles"); }); $("tImg").addEventListener("click", function () { setTab("images"); });
  document.querySelectorAll(".seg [data-mode]").forEach(function (b) { b.addEventListener("click", function () { state.mode = b.dataset.mode; SD.lsSet("studydesk_mode", state.mode); paintMode(); buildPaperFilters(); }); });
  $("sform").addEventListener("submit", function (e) {
    e.preventDefault(); var v = $("q").value.replace(/\s+/g, " ").trim();
    if (v.length < 2) { status(state.tab === "images" ? "iStatus" : "pStatus", "Type at least 2 characters to search.", "warn"); $("q").focus(); return; }
    state.q = v; loadedP = loadedI = ""; setUrl(); saveRecent(v);
    if (state.tab === "images") runImages(); else runPapers();
  });

  $("q").value = state.q; paintTabs(); paintMode(); buildPaperFilters(); buildImageFilters();
  if (state.q.length >= 2) { saveRecent(state.q); if (state.tab === "images") runImages(); else runPapers(); }
})();
