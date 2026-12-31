/* StudyDesk My Library: pinned papers, pinned images and projects (guest projects live in this browser). */
(function () {
  "use strict";
  var SD = window.SD, $ = SD.$, el = SD.el, ic = SD.ic, Cite = window.SDCite;
  var KEY = "studydesk_v2", user = null, store = null, remote = null;

  var norm = function (t) { return String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); };
  var blank = function (name) { return { name: name, papers: [], images: [], cards: [], notes: "", share: null }; };
  function status(msg, kind) { var e = $("lStatus"); e.hidden = !msg; e.textContent = msg || ""; e.className = "status" + (kind ? " " + kind : ""); }
  function copyText(t, btn) {
    function done() { var o = btn.dataset.label || btn.textContent; btn.dataset.label = o; btn.textContent = "Copied ✓"; setTimeout(function () { btn.textContent = o; }, 1400); }
    function fb() { var ta = el("textarea"); ta.value = t; ta.setAttribute("readonly", ""); document.body.append(ta); ta.select(); try { document.execCommand("copy"); done(); } catch (e) {} ta.remove(); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, fb); else fb();
  }
  function btn(cls, icon, text) { var b = el("button", cls); b.type = "button"; if (icon) b.append(ic(icon)); b.append(document.createTextNode(text)); return b; }
  function authorLine(p, n) { var a = p.authors || []; if (!a.length) return "Unknown author"; var f = function (x) { return (x.given ? x.given[0] + ". " : "") + x.family; }; return a.slice(0, n).map(f).join(", ") + (a.length > n ? " et al." : ""); }
  function snippet(t) { t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > 200 ? t.slice(0, 197).trim() + "…" : t; }

  /* ---------- storage ---------- */
  function guestLoad() {
    try { var o = JSON.parse(SD.lsGet(KEY) || "null"); if (o && o.projects && o.cur && o.projects[o.cur]) return o; } catch (e) {}
    return { cur: "g1", projects: { g1: blank("My first project") }, goal: "" };
  }
  function saveGuest() { SD.lsSet(KEY, JSON.stringify(store)); }
  function cur() { return user ? remote.data : store.projects[store.cur]; }
  function persist(section) {
    if (!user) { saveGuest(); return Promise.resolve(); }
    var b = {}; b[section] = cur()[section];
    return SD.api("PUT", "/api/projects/" + encodeURIComponent(remote.id), b, remote.csrf);
  }
  function load() {
    return SD.me.then(function (m) {
      user = m.user || null;
      if (!user) { store = guestLoad(); return; }
      return SD.api("GET", "/api/projects").then(function (j) {
        var list = (j.projects || []).slice().sort(function (a, b) { return (b.updated_at || 0) - (a.updated_at || 0); });
        if (!list.length) throw new Error("No project yet. Open the Workspace to make one.");
        return SD.api("GET", "/api/projects/" + encodeURIComponent(list[0].id)).then(function (p) { remote = { id: list[0].id, data: p, csrf: m.csrf, name: list[0].name }; });
      });
    });
  }

  /* ---------- tabs ---------- */
  var tab = "papers";
  function setTab(t) {
    tab = t;
    [["papers", "lPapers", "secPapers"], ["images", "lImages", "secImages"], ["projects", "lProjects", "secProjects"]].forEach(function (x) {
      $(x[1]).setAttribute("aria-pressed", String(x[0] === t)); $(x[2]).hidden = x[0] !== t;
    });
  }
  $("lPapers").addEventListener("click", function () { setTab("papers"); });
  $("lImages").addEventListener("click", function () { setTab("images"); });
  $("lProjects").addEventListener("click", function () { setTab("projects"); });

  /* ---------- papers ---------- */
  var CITE_STYLES = [["apa", "APA"], ["mla", "MLA"], ["chicago", "Chicago"], ["bib", "BibTeX"]];
  function openPaper(p) {
    var body = $("paperSheetBody"); body.replaceChildren();
    body.append(el("h3", "", p.title), el("div", "meta", authorLine(p, 4) + (p.year ? " (" + p.year + ")" : "") + (p.venue ? " • " + p.venue : "")));
    body.append(el("h3", "", "Abstract"), el("div", "abs", p.abstract || "No abstract is saved for this paper. Open the source to read it."));
    var style = "apa", box = el("div", "citebox"), styles = el("div", "styles"), row = el("div", "row3");
    function draw() { box.textContent = Cite.cite(p, style); Array.prototype.forEach.call(styles.children, function (b) { b.setAttribute("aria-pressed", String(b.dataset.s === style)); }); }
    CITE_STYLES.forEach(function (s) { var b = el("button", "", s[1]); b.type = "button"; b.dataset.s = s[0]; b.addEventListener("click", function () { style = s[0]; draw(); }); styles.append(b); });
    var src = SD.safeUrl(p.url) || SD.safeUrl(p.pdf), open = el("a", "btn"); open.append(ic("ext"), document.createTextNode("Open source"));
    if (src) { open.href = src; open.target = "_blank"; open.rel = "noopener noreferrer"; } else open.hidden = true;
    row.append(styles, open); body.append(row, box);
    var cite = el("button", "btn primary block", "Cite"); cite.type = "button"; cite.addEventListener("click", function () { copyText(box.textContent, cite); });
    body.append(cite); draw(); SD.openSheet("paperSheet");
  }
  function removeItem(list, item) {
    var c = cur(); c[list] = c[list].filter(function (x) { return x !== item; });
    return persist(list).then(render, function (e) { status(e.message || "Could not save.", "err"); });
  }
  function paperCard(p) {
    var card = el("article", "pc"), tile = el("div", "tile"); tile.append(ic("doc"));
    var head = el("div"); head.append(el("h3", "", p.title), el("div", "meta", authorLine(p, 3) + (p.year ? " (" + p.year + ")" : "") + (p.venue ? " • " + p.venue : "")));
    card.append(tile, head);
    if (p.abstract) card.append(el("p", "snip", snippet(p.abstract)));
    var acts = el("div", "acts"), pv = btn("btn", "eye", "Open"), ct = btn("btn", "quote", "Cite"), rm = btn("btn", "x", "Remove");
    pv.addEventListener("click", function () { openPaper(p); }); ct.addEventListener("click", function () { openPaper(p); });
    rm.addEventListener("click", function () { removeItem("papers", p); });
    acts.append(pv, ct, rm); card.append(acts); return card;
  }

  /* ---------- images ---------- */
  function licName(im) { return im.lc === "PD" ? "Public domain" : im.lc === "PIX" ? "Pixabay license" : im.lc === "other" ? (im.license || "Other license") : "CC " + im.lc; }
  function openImage(im) {
    var body = $("imageSheetBody"); body.replaceChildren();
    var img = el("img", "simg"); img.src = SD.safeUrl(im.full) || SD.safeUrl(im.thumb); img.alt = im.title; img.referrerPolicy = "no-referrer";
    img.addEventListener("error", function () { img.src = SD.safeUrl(im.thumb); }, { once: true });
    var credit = Cite.attribution(im), box = el("div", "citebox", credit), row = el("div", "row3");
    var cp = btn("btn", "copy", "Copy credit"), full = el("a", "btn"); full.append(ic("ext"), document.createTextNode("Open source"));
    var href = SD.safeUrl(im.page) || SD.safeUrl(im.full); if (href) { full.href = href; full.target = "_blank"; full.rel = "noopener noreferrer"; } else full.hidden = true;
    cp.addEventListener("click", function () { copyText(credit, cp); }); row.append(cp, full);
    body.append(img, el("h3", "", im.title), el("div", "meta", licName(im) + " • " + (im.src || "")), box, row); SD.openSheet("imageSheet");
  }
  function imageCard(im) {
    var c = el("div", "ic-card"), ph = el("button", "ph"); ph.type = "button"; ph.setAttribute("aria-label", "Open " + im.title);
    var img = el("img"); img.src = SD.safeUrl(im.thumb); img.alt = im.title; img.loading = "lazy"; img.referrerPolicy = "no-referrer";
    var lb = el("span", "lb"); lb.append(ic("copyright"), document.createTextNode(im.lc === "other" ? "License" : im.lc === "PIX" ? "Pixabay" : im.lc)); ph.append(img, lb); if (/^\/img\//.test(im.thumb)) SD.imgRetry(img, ph);
    ph.addEventListener("click", function () { openImage(im); });
    var rm = btn("btn", "x", "Remove"); rm.addEventListener("click", function () { removeItem("images", im); });
    c.append(ph, el("b", "", im.title), el("small", "", (im.creator && im.creator !== "Unknown" ? "Photo: " + im.creator : "Credit: " + im.src)), rm); return c;
  }

  /* ---------- projects (this browser) ---------- */
  var nameMode = null;
  function projRow(id) {
    var p = store.projects[id], box = el("div", "proj" + (id === store.cur ? " cur" : ""));
    box.append(el("h3", "", p.name), el("div", "meta", (p.papers || []).length + " papers • " + (p.images || []).length + " images" + (id === store.cur ? " • current" : "")));
    var acts = el("div", "acts"), use = btn("btn" + (id === store.cur ? "" : " primary"), "check", id === store.cur ? "In use" : "Use"), rn = btn("btn", "doc", "Rename"), del = btn("btn", "x", "Delete");
    use.disabled = id === store.cur;
    use.addEventListener("click", function () { store.cur = id; saveGuest(); render(); });
    rn.addEventListener("click", function () { nameMode = { id: id }; $("nameIn").value = p.name; SD.openSheet("nameSheet"); $("nameIn").focus(); });
    del.addEventListener("click", function () {
      if (Object.keys(store.projects).length < 2) { status("You need at least one project.", "warn"); return; }
      if (!confirm("Delete “" + p.name + "” and everything pinned in it?")) return;
      delete store.projects[id]; if (store.cur === id) store.cur = Object.keys(store.projects)[0]; saveGuest(); render();
    });
    acts.append(use, rn, del); box.append(acts); return box;
  }
  $("newProj").addEventListener("click", function () { nameMode = { id: null }; $("nameIn").value = ""; SD.openSheet("nameSheet"); $("nameIn").focus(); });
  $("nameForm").addEventListener("submit", function (e) {
    e.preventDefault(); var v = $("nameIn").value.replace(/\s+/g, " ").trim().slice(0, 60); if (!v || !nameMode) return;
    if (nameMode.id) store.projects[nameMode.id].name = v;
    else { var id = "g" + Date.now().toString(36); store.projects[id] = blank(v); store.cur = id; }
    saveGuest(); SD.closeSheet(); render();
  });

  /* ---------- draw ---------- */
  function render() {
    var c = cur(), pn = user ? (remote.name || "Project") : store.projects[store.cur].name;
    $("projLine").textContent = "Project: " + pn;
    $("nP").textContent = (c.papers || []).length; $("nI").textContent = (c.images || []).length;
    var pl = $("paperList"); pl.replaceChildren();
    if (!c.papers.length) pl.append(el("p", "empty", "No pinned papers yet. Search for articles and tap Pin."));
    c.papers.forEach(function (p) { pl.append(paperCard(p)); });
    var ig = $("imgGrid"); ig.replaceChildren();
    if (!c.images.length) ig.append(el("p", "empty", "No pinned images yet. Search the Images tab and tap Pin."));
    c.images.forEach(function (im) { ig.append(imageCard(im)); });
    var pj = $("projList"); pj.replaceChildren();
    if (user) { pj.append(el("p", "empty", "Your projects are in the Workspace.")); $("newProj").hidden = true; }
    else Object.keys(store.projects).forEach(function (id) { pj.append(projRow(id)); });
  }
  load().then(function () { setTab("papers"); render(); }, function (e) { status(e.message || "Could not load your library.", "err"); });
})();
