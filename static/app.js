"use strict";
/* StudyDesk front end. Talks to the Flask API in app.py. Everything the server sends is shown with
   textContent (never innerHTML). The page has no inline scripts or styles (see the CSP header). */
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const safeUrl = u => { if (typeof u === "string" && /^\/img\/[\w-]+\/(prev|small|large)$/.test(u)) return u; try { const x = new URL(u); return x.protocol === "https:" ? x.href : ""; } catch { return ""; } };
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const normTitle = t => String(t||"").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/* ============ SERVER CALLS ============ */
let CSRF = "", ME = null;
async function api(method, path, data){
  const opt = { method, headers: { "X-CSRF": CSRF }, credentials: "same-origin" };
  if (data !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(data); }
  let r; try { r = await fetch(path, opt); } catch { throw new Error("Cannot reach the server. Check your connection."); }
  let j = null; try { j = await r.json(); } catch {}
  if (!r.ok) { const e = new Error((j && j.error) || ("Error " + r.status)); e.status = r.status; throw e; }
  if (j && j.csrf) CSRF = j.csrf;
  return j;
}

/* ============ STATE & SAVING ============ */
/* Guest: everything is kept in this browser (localStorage).
   Logged in: projects live in the database; only the parts that changed are sent. */
const KEY = "studydesk_v2";
let S = { cur: "", projects: {}, goal: "" };
let projList = [];                 // logged in: [{id, name}]
const dirty = new Set();
let saveT = null, retryT = null, saving = false;
const P = () => S.projects[S.cur];
const blankProject = name => ({ name, papers: [], images: [], cards: [], notes: "", share: null });
function guestLoad(){
  try { const r = localStorage.getItem(KEY); if (r) { const o = JSON.parse(r); if (o && o.projects && o.cur && o.projects[o.cur]) { S = o; return; } } } catch {}
  S = { cur: "g1", projects: { g1: blankProject("My first project") }, goal: S.goal || "" };
}
function guestHasData(){
  try { const r = localStorage.getItem(KEY); if (!r) return false; const o = JSON.parse(r); return Object.values(o.projects || {}).some(p => (p.papers||[]).length || (p.images||[]).length || (p.cards||[]).length || (p.notes||"").trim()); } catch { return false; }
}
function saveLocalPrefs(){ try { localStorage.setItem("studydesk_goal", S.goal || ""); } catch {} }
function setSaveState(txt, bad){ const e = $("saveState"); e.textContent = txt; e.className = bad ? "bad" : ""; }
function save(section){
  if (!ME) { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} }, 250); return; }
  if (section) dirty.add(section);
  setSaveState("Saving…"); clearTimeout(saveT); saveT = setTimeout(syncNow, 1200);
}
async function syncNow(){
  if (!ME || !dirty.size || saving) return;
  saving = true; const id = S.cur, pr = S.projects[id]; const secs = [...dirty]; dirty.clear(); const body = {};
  secs.forEach(k => body[k] = pr[k]);
  try { await api("PUT", "/api/projects/" + id, body); setSaveState("Saved ✓"); }
  catch (e) { secs.forEach(k => dirty.add(k)); setSaveState("Not saved. Retrying…", true); clearTimeout(retryT); retryT = setTimeout(() => { retryT = null; syncNow(); }, 5000); if (e.status === 401) { setSaveState("Logged out. Log in again.", true); } }
  finally { saving = false; if (dirty.size && !retryT) saveT = setTimeout(syncNow, 300); }
}
function flush(){ clearTimeout(saveT); if (!ME) { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} return; }
  if (!dirty.size) return; const id = S.cur, pr = S.projects[id], body = {}; dirty.forEach(k => body[k] = pr[k]); dirty.clear();
  try { fetch("/api/projects/" + id, { method: "PUT", keepalive: true, credentials: "same-origin", headers: { "X-CSRF": CSRF, "Content-Type": "application/json" }, body: JSON.stringify(body) }); } catch {} }
window.addEventListener("pagehide", flush);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
async function waitSaved(){ clearTimeout(saveT); for (let i = 0; i < 30 && (dirty.size || saving); i++) { if (!saving) await syncNow(); else await new Promise(r => setTimeout(r, 200)); } }

/* ============ PAPERS ============ */
let results = [];     // in the order the server sent them
let current = null;   // paper in reader
let lastQuery = "";

function sortedPapers(){
  let a = results.slice();
  if ($("oaOnly").checked) a = a.filter(p => p.pdf);
  const s = $("sortBy").value;
  if (s === "cit") a.sort((x, y) => y.cited - x.cited);
  else if (s === "new") a.sort((x, y) => (+y.year || 0) - (+x.year || 0));
  return a;
}
function authorLine(p, max){
  const n = p.authors.map(a => (a.given ? a.given + " " : "") + a.family);
  if (!n.length) return "Unknown author";
  max = max || 4; return n.length > max ? n.slice(0, max).join(", ") + " et al." : n.join(", ");
}
function renderPapers(){
  const list = $("paperList"); list.replaceChildren();
  const arr = sortedPapers();
  $("resCount").textContent = results.length ? arr.length + " of " + results.length + " papers" : "";
  if (!arr.length) { list.append(el("div", "empty", results.length ? "No paper matches that filter." : "No papers found. Try fewer or different words.")); return; }
  arr.forEach(p => {
    const c = el("div", "card"); const h = el("h3"); const b = el("button", null, p.title); b.type = "button";
    b.addEventListener("click", () => openPaper(p)); h.append(b); c.append(h);
    c.append(el("div", "meta", authorLine(p) + " · " + (p.year || "n.d.") + (p.venue ? " · " + p.venue : "")));
    const r = el("div");
    if (p.pdf) r.append(Object.assign(el("span", "badge oa", "Free full text")));
    r.append(el("span", "badge", p.cited + " citations")); r.append(el("span", "badge", p.src));
    c.append(r); list.append(c);
  });
}
/* ---- key sentences: plain scoring, no AI ---- */
const MARKERS = [
  [/\b(we (found|show|demonstrate|conclude|propose|present|find))\b/i, 3],
  [/\b(results?|findings?)\b/i, 2], [/\b(demonstrate[sd]?|reveal(s|ed)?|indicate[sd]?|suggest(s|ed)?)\b/i, 2],
  [/\b(conclude[sd]?|conclusions?|in summary|overall)\b/i, 3], [/\bsignificant(ly)?\b/i, 2],
  [/\b(increase[sd]?|decrease[sd]?|reduce[sd]?|improve[sd]?|higher|lower)\b/i, 1],
  [/\b(aim|objective|purpose)s?\b/i, 1], [/\d+(\.\d+)?\s?%|\bp\s?[<=]\s?0?\.\d+/i, 2], [/\b(this (study|paper|work|review))\b/i, 1]
];
function sentences(t){ return (t.replace(/\s+/g, " ").match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) || []).map(s => s.trim()).filter(s => s.length > 20); }
function scoreSentence(s){ let n = 0; MARKERS.forEach(([re, w]) => { if (re.test(s)) n += w; }); if (s.length > 280) n -= 1; return n; }
function pickKeys(sents, k){
  const sc = sents.map((s, i) => ({ i, n: scoreSentence(s) + (i === sents.length - 1 ? .5 : 0) })).filter(x => x.n >= 2);
  sc.sort((a, b) => b.n - a.n || a.i - b.i); return new Set(sc.slice(0, k).map(x => x.i));
}

/* ---- citations ---- */
const initials = g => (g || "").split(/[\s-]+/).filter(Boolean).map(x => x[0].toUpperCase() + ".").join(" ");
function doiUrl(p){ return p.doi ? "https://doi.org/" + p.doi : (p.url || ""); }
function listAPA(a){
  const n = a.map(x => x.family + (x.given ? ", " + initials(x.given) : ""));
  if (!n.length) return ""; if (n.length === 1) return n[0];
  if (n.length <= 20) return n.slice(0, -1).join(", ") + ", & " + n[n.length - 1];
  return n.slice(0, 19).join(", ") + ", . . . " + n[n.length - 1];
}
function listMLA(a){
  if (!a.length) return ""; const f = a[0].family + (a[0].given ? ", " + a[0].given : "");
  if (a.length === 1) return f; if (a.length === 2) return f + ", and " + a[1].given + " " + a[1].family;
  return f + ", et al";
}
function listChicago(a){
  if (!a.length) return ""; const first = a[0].family + (a[0].given ? ", " + a[0].given : "");
  const rest = a.slice(1).map(x => (x.given ? x.given + " " : "") + x.family);
  const all = [first, ...rest]; if (all.length === 1) return all[0];
  return all.slice(0, -1).join(", ") + ", and " + all[all.length - 1];
}
const endDot = s => /[.?!]$/.test(s) ? s : s + ".";
function cite(p, style){
  const t = p.title, y = p.year || "n.d.", v = p.venue, u = doiUrl(p);
  if (style === "apa") return [endDot(listAPA(p.authors) || t), "(" + y + ").", listAPA(p.authors) ? endDot(t) : "", v ? v + "." : "", u].filter(Boolean).join(" ").replace(/\s+/g, " ");
  if (style === "mla") return [listMLA(p.authors) ? endDot(listMLA(p.authors)) : "", "“" + endDot(t) + "”", v ? v + "," : "", (p.year ? y + "," : ""), u ? u.replace(/^https?:\/\//, "") + "." : ""].filter(Boolean).join(" ").replace(/,\s*\./, ".");
  if (style === "chicago") return [listChicago(p.authors) ? endDot(listChicago(p.authors)) : "", "“" + endDot(t) + "”", v ? v + "" : "", p.year ? "(" + y + ")." : "", u ? u + "." : ""].filter(Boolean).join(" ").replace(/\.\./g, ".");
  const key = ((p.authors[0] && p.authors[0].family) || "anon").replace(/[^A-Za-z]/g, "").toLowerCase() + (p.year || "") + (t.split(/\s+/)[0] || "").replace(/[^A-Za-z]/g, "").toLowerCase();
  const au = p.authors.map(a => a.family + (a.given ? ", " + a.given : "")).join(" and ");
  const bt = s => String(s).replace(/[{}\\]/g, "");
  return "@article{" + key + ",\n  title = {" + bt(t) + "},\n" + (au ? "  author = {" + bt(au) + "},\n" : "") + (p.year ? "  year = {" + p.year + "},\n" : "") +
    (v ? "  journal = {" + bt(v) + "},\n" : "") + (p.doi ? "  doi = {" + p.doi + "},\n" : "") + (u ? "  url = {" + u + "}\n" : "") + "}";
}
const shortSrc = p => { const a = p.authors; const n = !a.length ? "Anon." : a.length === 1 ? a[0].family : a.length === 2 ? a[0].family + " & " + a[1].family : a[0].family + " et al."; return "(" + n + ", " + (p.year || "n.d.") + ")"; };

/* ---- reader ---- */
function isPinned(p){ return P().papers.some(x => (x.doi && x.doi === p.doi) || normTitle(x.title) === normTitle(p.title)); }
function copyText(t, btn){
  const done = () => { if (btn) { const o = btn.textContent; btn.textContent = "Copied"; setTimeout(() => btn.textContent = o, 1200); } };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, () => fallbackCopy(t, done)); else fallbackCopy(t, done);
}
function fallbackCopy(t, done){ const ta = document.createElement("textarea"); ta.value = t; document.body.append(ta); ta.select(); try { document.execCommand("copy"); done(); } catch {} ta.remove(); }

function openPaper(p){
  current = p; const v = $("docView"); v.replaceChildren(); v.className = "reader";
  v.append(el("h2", null, p.title));
  v.append(el("div", "meta", authorLine(p, 8) + " · " + (p.year || "n.d.") + (p.venue ? " · " + p.venue : "") + " · " + p.cited + " citations · from " + p.src));
  const row = el("div", "row");
  const pin = el("button", "btn small", isPinned(p) ? "Pinned ✓" : "📌 Pin"); pin.type = "button";
  pin.onclick = () => { if (!isPinned(p)) { P().papers.push(slimPaper(p)); save("papers"); pin.textContent = "Pinned ✓"; renderPins(); } };
  row.append(pin);
  const g = el("button", "btn small", "🕸 Show graph"); g.type = "button"; g.onclick = () => showGraph(p); row.append(g);
  if (p.pdf) { const a = el("a", "btn small", "Free full text ↗"); a.href = p.pdf; a.target = "_blank"; a.rel = "noopener noreferrer"; row.append(a); }
  if (p.url) { const a = el("a", "btn small", "Publisher page ↗"); a.href = p.url; a.target = "_blank"; a.rel = "noopener noreferrer"; row.append(a); }
  v.append(row);
  const abs = el("div", "abs"); abs.id = "absText";
  if (p.abstract) {
    const ss = sentences(p.abstract); const keys = pickKeys(ss, 3);
    if (keys.size) v.append(el("div", "keybox", "Highlighted: the sentences that use result or conclusion wording. A quick guide, not a summary. Read the whole abstract."));
    ss.forEach((s, i) => { const sp = el("span", keys.has(i) ? "key" : "", s + " "); abs.append(sp); });
    if (!ss.length) abs.textContent = p.abstract;
  } else abs.append(el("span", "muted", "No abstract is available from these sources. Use the links above to open the paper."));
  v.append(abs);
  const tools = el("div", "row"); const cardBtn = el("button", "btn small", "Selection → flashcard"); cardBtn.type = "button";
  cardBtn.onclick = () => { const s = selText(); if (!s) { alert("Select some text in the abstract first."); return; } $("cf").value = s.slice(0, 300); setTool("cards"); setMobile("tools"); $("cb").focus(); };
  const qBtn = el("button", "btn small", "Selection → quote in notes"); qBtn.type = "button"; qBtn.onclick = () => addQuote();
  tools.append(cardBtn, qBtn); v.append(tools);
  const box = el("div", "cite"); box.append(el("strong", null, "Cite this paper"));
  const sel = el("div", "row");
  [["apa","APA 7"],["mla","MLA 9"],["chicago","Chicago"],["bib","BibTeX"]].forEach(([k, lab], i) => {
    const b = el("button", "btn small", lab); b.type = "button"; b.onclick = () => { pre.textContent = cite(p, k); cp.onclick = () => copyText(pre.textContent, cp); }; sel.append(b);
  });
  const pre = el("pre", null, cite(p, "apa")); const cp = el("button", "btn small", "Copy"); cp.type = "button"; cp.onclick = () => copyText(pre.textContent, cp);
  box.append(sel, pre, cp, el("div", "tiny muted", "Auto-built from the paper’s data. Names and capitals can be wrong, so check against your style guide."));
  v.append(box);
  v.append(sourceCheck(p));
  showLeft("doc"); setMobile("read");
}
/* ---- source check: facts about the record, not a quality score ---- */
function sourceSignals(p){
  const out = []; const add = (ok, t) => out.push({ ok, t }); const yr = parseInt(p.year, 10); const now = new Date().getFullYear();
  add(p.authors.length > 0, p.authors.length ? "Named author" + (p.authors.length > 1 ? "s: " + authorLine(p, 3) : ": " + authorLine(p, 1)) + "." : "No author names listed. Find out who wrote it.");
  if (yr) add(now - yr <= 10, "Published " + yr + (now - yr <= 10 ? "." : " (over 10 years ago). Fine for background, but look for newer work."));
  else add(false, "No publication year listed.");
  add(!!p.doi, p.doi ? "Has a DOI, a permanent link to this exact paper." : "No DOI found.");
  add(!!p.venue, p.venue ? "Appears in “" + p.venue + "”." : "No journal or venue listed.");
  add(!!p.abstract, p.abstract ? "Abstract available." : "No abstract here. Open the paper before you rely on it.");
  add(!!p.pdf, p.pdf ? "Free full text link available." : "No free full text found here. Try the publisher page or your school library.");
  add(p.cited > 0, p.cited > 0 ? "Cited by " + p.cited + " papers. More citations means more attention, not that it is right." : "Not cited yet. That is normal for a new paper.");
  const t = String(p.type || "").toLowerCase();
  if (/preprint|posted-content/.test(t)) add(false, "Preprint: it may not have been reviewed by other experts yet.");
  else if (t === "review") add(null, "Review article: it summarizes other studies. Check the original ones too.");
  return out;
}
function sourceCheck(p){
  const d = el("details", "cite"); d.append(el("summary", null, "Source check (signals, not proof)"));
  const ul = el("ul", "sig"); sourceSignals(p).forEach(x => ul.append(el("li", x.ok === true ? "ok" : x.ok === false ? "warn" : "", x.t))); d.append(ul);
  d.append(el("div", "tiny muted", "Also ask: Does it answer my question? Do other sources agree? Who paid for the study? These signals come from the record, so a missing item may only mean the source did not list it."));
  return d;
}
const slimPaper = p => ({ oa: p.oa, doi: p.doi, title: p.title, authors: p.authors, year: p.year, venue: p.venue, cited: p.cited, abstract: p.abstract, pdf: p.pdf, url: p.url, refs: (p.refs||[]).slice(0,40), related: (p.related||[]).slice(0,40), type: p.type || "", src: p.src });
function selText(){ const s = window.getSelection ? String(window.getSelection()) : ""; return s.replace(/\s+/g, " ").trim(); }

/* ============ IMAGES ============ */
let images = [];
function attribution(im){
  return "“" + im.title + "”" + (im.creator && im.creator !== "Unknown" ? " by " + im.creator : "") + (im.year ? ", " + im.year : "") + ". " + im.license + ". Source: " + im.src + (im.page ? ". " + im.page : "") + ".";
}

function orientOf(im){ if (!im.w || !im.h) return ""; return im.w >= im.h ? "land" : "port"; }
function applyImgFilter(){
  const l = $("licSel").value, o = $("oriSel").value;
  document.querySelectorAll("#imgGrid .img").forEach(c => {
    const okL = l === "all" || c.dataset.lc === l; const okO = o === "all" || !c.dataset.ori || c.dataset.ori === o;
    c.classList.toggle("hide", !(okL && okO));
  });
}
function renderImages(){
  const g = $("imgGrid"); g.replaceChildren(); $("imgViewer").replaceChildren();
  $("imgEmpty").hidden = images.length > 0; if (!images.length) $("imgEmpty").textContent = "No free-to-use images found. Try other words.";
  images.forEach(im => {
    const c = el("div", "img"); c.dataset.lc = im.lc; c.dataset.ori = orientOf(im);
    const b = el("button", "thumb"); b.type = "button"; b.setAttribute("aria-label", "Open " + im.title);
    const img = new Image(); img.alt = im.title; img.loading = "lazy"; img.referrerPolicy = "no-referrer"; img.src = im.thumb; img.className = "thumb"; img.style.pointerEvents = "none";
    img.addEventListener("load", () => { if (!im.w) { im.w = img.naturalWidth; im.h = img.naturalHeight; c.dataset.ori = orientOf(im); applyImgFilter(); } });
    img.addEventListener("error", () => c.classList.add("hide"));
    b.append(img); b.onclick = () => openImage(im); c.append(b);
    const cap = el("div", "cap"); cap.append(el("b", null, im.title), el("span", "muted", im.lc === "other" ? im.license : (im.lc === "PD" ? "Public domain" : "CC " + im.lc))); c.append(cap);
    g.append(c);
  });
  applyImgFilter();
}
function openImage(im, target){
  const v = target || $("imgViewer"); v.replaceChildren(); const box = el("div", "viewer");
  const i = new Image(); i.alt = im.title; i.referrerPolicy = "no-referrer"; i.src = im.thumb; box.append(i);
  box.append(el("strong", null, im.title));
  box.append(el("div", "tiny muted", (im.creator || "Unknown") + (im.year ? " · " + im.year : "") + " · " + im.license));
  const at = el("div", "attr", attribution(im)); box.append(at);
  if (im.lc === "other") box.append(el("div", "status warn", "This license is not one of the three simple ones. Open the source page and read the terms before you use it."));
  const r = el("div", "row"); const cp = el("button", "btn small", "Copy credit line"); cp.type = "button"; cp.onclick = () => copyText(attribution(im), cp);
  const pin = el("button", "btn small", "📌 Pin image"); pin.type = "button"; pin.onclick = () => { if (!P().images.some(x => x.thumb === im.thumb)) { P().images.push(im); save("images"); renderPins(); } pin.textContent = "Pinned ✓"; };
  r.append(cp, pin);
  if (im.full && im.full !== im.thumb) { const a = el("a", "btn small", "Open full size ↗"); a.href = im.full; a.target = "_blank"; a.rel = "noopener noreferrer"; r.append(a); }
  if (im.page) { const a = el("a", "btn small", "Source page ↗"); a.href = im.page; a.target = "_blank"; a.rel = "noopener noreferrer"; r.append(a); }
  const x = el("button", "btn small", "Close"); x.type = "button"; x.onclick = () => v.replaceChildren(); r.append(x);
  box.append(r); box.append(el("div", "tiny muted", "Licenses are read from the source. Open the source page to confirm before you publish."));
  v.append(box); v.scrollIntoView({ block: "nearest" });
}
$("licSel").onchange = applyImgFilter; $("oriSel").onchange = applyImgFilter;

/* ---- kind of image: adds a search word, then searches images again ---- */
const KINDS = [["Any", ""], ["Diagram", "diagram"], ["Map", "map"], ["Chart", "chart graph"], ["Anatomy", "anatomy"]];
let kind = "", imgSeq = 0;
const imageQuery = q => (q + " " + kind).trim();
(function buildKinds(){
  const w = $("imgKinds");
  KINDS.forEach(([lab, term]) => { const b = el("button", "chip", lab); b.type = "button"; b.setAttribute("aria-pressed", term === kind ? "true" : "false");
    b.onclick = () => { kind = term; [...w.children].forEach(x => x.setAttribute("aria-pressed", x === b ? "true" : "false")); if (lastQuery) searchImagesOnly(); }; w.append(b); });
})();
async function searchImagesOnly(){
  const my = ++imgSeq; status("imgStatus", "Searching images…");
  const im = await api("GET", "/api/search/images?q=" + encodeURIComponent(imageQuery(lastQuery))).catch(e => ({ images: [], notes: [e.message] }));
  if (my !== imgSeq) return; images = im.images || []; $("imgFilters").hidden = !images.length;
  const n = (im.notes || []).map(x => x.replace(/[.]$/, "")); status("imgStatus", n.length ? n.join(". ") + "." : "", n.length ? (images.length ? "warn" : "err") : ""); renderImages();
}

/* ============ SEARCH FLOW ============ */
function status(id, msg, kind){ const e = $(id); e.hidden = !msg; e.textContent = msg || ""; e.className = "status" + (kind ? " " + kind : ""); }
let searchSeq = 0;
function runSearch(q){ $("q").value = q; $("sform").requestSubmit(); }
$("sform").addEventListener("submit", async ev => {
  ev.preventDefault(); const q = $("q").value.trim(); if (q.length < 2) return;
  const my = ++searchSeq; lastQuery = q; $("tInfo").textContent = "Topic: " + q;
  status("paperStatus", "Searching OpenAlex, arXiv and Crossref…"); status("imgStatus", "Searching Pixabay, Openverse and NASA…");
  showLeft("res"); histLoaded = false;
  const enc = encodeURIComponent(q);
  const [pa, im] = await Promise.all([
    api("GET", "/api/search/papers?q=" + enc).catch(e => ({ papers: [], notes: [e.message] , failed: true })),
    api("GET", "/api/search/images?q=" + encodeURIComponent(imageQuery(q))).catch(e => ({ images: [], notes: [e.message], failed: true }))]);
  if (my !== searchSeq) return;
  results = pa.papers || []; images = im.images || [];
  $("paperFilters").hidden = !results.length; $("imgFilters").hidden = !images.length;
  const pn = (pa.notes || []).map(n => n.replace(/[.]$/, ""));
  status("paperStatus", pn.length ? pn.join(". ") + "." + (results.length ? " Showing what the other source returned." : " Try again in a moment.") : "", pn.length ? (results.length ? "warn" : "err") : "");
  const inn = (im.notes || []).map(n => n.replace(/[.]$/, ""));
  status("imgStatus", inn.length ? inn.join(". ") + "." : "", inn.length ? (images.length ? "warn" : "err") : "");
  renderPapers(); renderImages(); setVis("images");
});
$("oaOnly").onchange = renderPapers; $("sortBy").onchange = renderPapers;

/* ---- left pane views ---- */
const LEFT = { res: "resView", doc: "docView", hist: "histView", news: "newsView" };
const LEFTTAB = { res: "tabRes", doc: "tabDoc", hist: "tabHist", news: "tabNews" };
function showLeft(which){
  Object.keys(LEFT).forEach(k => { $(LEFT[k]).hidden = k !== which; $(LEFTTAB[k]).setAttribute("aria-selected", k === which); });
  if (which === "hist") loadHistory(); if (which === "news") loadNews();
}
$("tabRes").onclick = () => showLeft("res");
$("tabDoc").onclick = () => { if (current) showLeft("doc"); };
$("tabHist").onclick = () => showLeft("hist");
$("tabNews").onclick = () => showLeft("news");

/* ---- history ---- */
let histLoaded = false;
async function loadHistory(){
  const v = $("histView"); v.replaceChildren();
  if (!ME) { v.append(el("div", "empty", "Log in to keep a history of your searches.")); return; }
  let h; try { h = (await api("GET", "/api/history")).history; } catch (e) { v.append(el("div", "status err", e.message)); return; }
  if (!h.length) { v.append(el("div", "empty", "No searches yet.")); return; }
  const top = el("div", "row"); const clr = el("button", "btn small", "Clear all history"); clr.type = "button";
  clr.onclick = async () => { if (!confirm("Delete your whole search history?")) return; try { await api("DELETE", "/api/history"); loadHistory(); } catch (e) { alert(e.message); } }; top.append(clr); v.append(top);
  h.forEach(x => { const r = el("div", "card hist"); const b = el("button", "q", x.query); b.type = "button"; b.onclick = () => runSearch(x.query);
    const d = el("button", "btn small", "✕"); d.type = "button"; d.setAttribute("aria-label", "Delete " + x.query); d.onclick = async () => { try { await api("DELETE", "/api/history/" + x.id); r.remove(); } catch (e) { alert(e.message); } };
    r.append(b, el("span", "tiny muted", new Date(x.created_at * 1000).toLocaleDateString()), d); v.append(r); });
}

/* ---- news ---- */
async function loadNews(){
  const v = $("newsView"); v.replaceChildren();
  if (ME && ME.admin) {
    const f = el("div", "card"); f.append(el("strong", null, "Post news (admin)"));
    const t = el("input"); t.type = "text"; t.maxLength = 120; t.placeholder = "Title"; t.setAttribute("aria-label", "News title");
    const b = el("textarea"); b.maxLength = 2000; b.placeholder = "Text"; b.setAttribute("aria-label", "News text");
    const go = el("button", "btn small primary", "Post"); go.type = "button";
    go.onclick = async () => { try { await api("POST", "/api/news", { title: t.value, body: b.value }); loadNews(); } catch (e) { alert(e.message); } };
    f.append(t, b, go); v.append(f);
  }
  let n; try { n = (await api("GET", "/api/news")).news; } catch (e) { v.append(el("div", "status err", e.message)); return; }
  if (!n.length) { v.append(el("div", "empty", "No announcements yet.")); return; }
  n.forEach(x => { const c = el("div", "card news"); c.append(el("h3", null, x.title), el("p", null, x.body), el("div", "tiny muted", new Date(x.created_at * 1000).toLocaleDateString()));
    if (ME && ME.admin) { const d = el("button", "btn small", "Remove"); d.type = "button"; d.onclick = async () => { try { await api("DELETE", "/api/news/" + x.id); loadNews(); } catch (e) { alert(e.message); } }; c.append(d); } v.append(c); });
}

/* ============ PANES / TABS ============ */
function setMobile(v){ $("main").dataset.view = v; document.querySelectorAll("#mobnav button").forEach(b => b.setAttribute("aria-selected", b.dataset.v === v)); }
document.querySelectorAll("#mobnav button").forEach(b => b.onclick = () => setMobile(b.dataset.v));
function setVis(v){ ["images","graph","pins","bib"].forEach(k => $("vt-" + k).hidden = k !== v); document.querySelectorAll("[data-vt]").forEach(b => b.setAttribute("aria-selected", b.dataset.vt === v)); if (v === "pins") renderPins(); if (v === "bib") renderBib(); }
document.querySelectorAll("[data-vt]").forEach(b => b.onclick = () => setVis(b.dataset.vt));
function setTool(t){ document.querySelectorAll(".tool").forEach(x => x.classList.toggle("on", x.id === "tl-" + t)); document.querySelectorAll("[data-tl]").forEach(b => b.setAttribute("aria-selected", b.dataset.tl === t)); if (t === "cards") renderCards(); }
document.querySelectorAll("[data-tl]").forEach(b => b.onclick = () => setTool(b.dataset.tl));

/* ============ GRAPH ============ */
async function showGraph(p){
  setVis("graph"); setMobile("visual"); $("graphEmpty").hidden = true; $("graphWrap").hidden = false;
  const svg = $("graphSvg"); svg.replaceChildren();
  if (!p.oa) { status("graphStatus", "The graph needs an OpenAlex record, and this paper came only from Crossref. Try another paper.", "warn"); return; }
  status("graphStatus", "Loading connected papers…");
  try {
    const g = await api("GET", "/api/graph/" + encodeURIComponent(p.oa));
    if (!g.refs.length && !g.related.length) { status("graphStatus", "OpenAlex has no linked papers for this one.", "warn"); return; }
    status("graphStatus", (g.notes || []).join(". "), (g.notes || []).length ? "warn" : ""); drawGraph(p, g.refs, g.related);
  } catch (e) { status("graphStatus", "Could not load the graph (" + e.message + ").", "err"); }
}

function drawGraph(p, refs, rels){
  const svg = $("graphSvg"); svg.replaceChildren(); const NS = "http://www.w3.org/2000/svg"; const mk = (t, a) => { const n = document.createElementNS(NS, t); for (const k in a) n.setAttribute(k, a[k]); return n; };
  const cx = 300, cy = 180; const nodes = [];
  const place = (arr, side, kind) => arr.forEach((w, i) => { const n = arr.length; const ang = (-70 + (140 * (n === 1 ? .5 : i / (n - 1)))) * Math.PI / 180; const r = 150 + (i % 2) * 24; nodes.push({ w, kind, x: cx + (side === "L" ? -1 : 1) * Math.cos(ang) * r * 1.5 * .9, y: cy + Math.sin(ang) * r * .98 }); });
  place(refs, "L", "ref"); place(rels, "R", "rel");
  nodes.forEach(n => { n.x = Math.max(30, Math.min(570, n.x)); n.y = Math.max(22, Math.min(338, n.y)); });
  nodes.forEach(n => svg.append(mk("line", { x1: cx, y1: cy, x2: n.x, y2: n.y, stroke: "currentColor", "stroke-opacity": ".25", "stroke-width": "1.2" })));
  const rad = w => 7 + Math.min(11, Math.log10(1 + (w.cited || 0)) * 3.2);
  const cap = $("graphCap");
  nodes.forEach(n => {
    const g = mk("g", { class: "node", tabindex: "0", role: "button", "aria-label": n.w.title + ", " + n.w.year }); const c = mk("circle", { cx: n.x, cy: n.y, r: rad(n.w), fill: n.kind === "ref" ? "var(--ref)" : "var(--rel)", stroke: "var(--panel)", "stroke-width": "1.5" });
    const t = mk("title", {}); t.textContent = n.w.title + " (" + (n.w.year || "n.d.") + ")"; g.append(c, t);
    const go = () => { svg.querySelectorAll(".node").forEach(x => x.classList.remove("sel")); g.classList.add("sel"); cap.textContent = n.w.title + " · " + (n.w.year || "n.d.") + " · " + n.w.cited + " citations"; openPaper(n.w); setMobile("read"); graphImages(n.w.title); };
    g.addEventListener("click", go); g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    svg.append(g);
  });
  const cg = mk("g", {}); cg.append(mk("circle", { cx, cy, r: 16, fill: "var(--ink)", stroke: "var(--panel)", "stroke-width": "2" }));
  const ct = mk("text", { x: cx, y: cy + 30, "text-anchor": "middle" }); ct.textContent = (p.title.length > 46 ? p.title.slice(0, 44) + "…" : p.title); cg.append(ct); svg.append(cg);
  graphImages(p.title);
  cap.textContent = "Showing " + refs.length + " cited and " + rels.length + " related papers. Click a circle to read it. Bigger circle = more citations.";
}

let gimgSeq = 0;
async function graphImages(title){
  const my = ++gimgSeq; const w = $("graphImgs"); w.replaceChildren(); $("graphImgView").replaceChildren();
  const q = String(title || "").split(/\s+/).slice(0, 8).join(" "); if (q.length < 2) return;
  $("graphImgNote").textContent = "Looking for images related to “" + q + "”…";
  let r; try { r = await api("GET", "/api/search/images?q=" + encodeURIComponent(q)); } catch (e) { if (my === gimgSeq) $("graphImgNote").textContent = "Related images unavailable (" + e.message + ")."; return; }
  if (my !== gimgSeq) return; const ims = (r.images || []).slice(0, 6);
  $("graphImgNote").textContent = ims.length ? "Related images for “" + q + "”. Click one for its credit line." : "No related images found for this paper.";
  ims.forEach(im => { const c = el("div", "img"); const b = el("button", "thumb"); b.type = "button"; b.setAttribute("aria-label", "Open " + im.title);
    const i = new Image(); i.alt = im.title; i.referrerPolicy = "no-referrer"; i.src = im.thumb; i.className = "thumb"; i.style.pointerEvents = "none"; i.addEventListener("error", () => c.classList.add("hide"));
    b.append(i); b.onclick = () => openImage(im, $("graphImgView")); c.append(b); w.append(c); });
}

/* ============ PINS & SHARING ============ */
function renderShare(v){
  if (!ME) return; const pr = P(); const box = el("div", "card sharebox"); box.append(el("strong", null, "Share this project"));
  box.append(el("div", "tiny muted", "Makes a link anyone can open to see your pinned papers, images and flashcards (read only). Notes are only included if you tick the box."));
  const inc = el("input"); inc.type = "checkbox"; inc.id = "shNotes"; inc.checked = !!(pr.share && pr.share.notes);
  const lab = el("label", "nomargin"); lab.append(inc, document.createTextNode(" Include my notes")); box.append(lab);
  const row = el("div", "row"); box.append(row);
  const draw = () => { row.replaceChildren(); if (pr.share) {
      const url = location.origin + "/s/" + pr.share.token; const i = el("input"); i.readOnly = true; i.value = url; i.setAttribute("aria-label", "Share link"); row.append(i);
      const cp = el("button", "btn small", "Copy link"); cp.type = "button"; cp.onclick = () => copyText(url, cp);
      const up = el("button", "btn small", "Update"); up.type = "button"; up.onclick = () => doShare(true);
      const off = el("button", "btn small", "Stop sharing"); off.type = "button"; off.onclick = () => doShare(false); row.append(cp, up, off);
    } else { const on = el("button", "btn small primary", "Create share link"); on.type = "button"; on.onclick = () => doShare(true); row.append(on); } };
  async function doShare(enable){ try { await waitSaved(); const r = await api("POST", "/api/projects/" + S.cur + "/share", { enable, include_notes: inc.checked }); pr.share = r.share; draw(); } catch (e) { alert(e.message); } }
  draw(); v.append(box);
}
function renderPins(){
  const v = $("vt-pins"); v.replaceChildren(); const pr = P(); if (!pr) return;
  renderShare(v); if (!$("vt-bib").hidden) renderBib();
  if (!pr.papers.length && !pr.images.length) { v.append(el("div", "empty", "Nothing pinned in this project yet. Use 📌 Pin on a paper or image.")); return; }
  if (pr.papers.length) { v.append(el("strong", null, "Papers (" + pr.papers.length + ")")); pr.papers.forEach((p, i) => {
    const c = el("div", "card"); const h = el("h3"); const b = el("button", null, p.title); b.type = "button"; b.onclick = () => openPaper(p); h.append(b); c.append(h, el("div", "meta", authorLine(p) + " · " + (p.year || "n.d.")));
    const rm = el("button", "btn small", "Remove"); rm.type = "button"; rm.onclick = () => { pr.papers.splice(i, 1); save("papers"); renderPins(); }; c.append(rm); v.append(c); }); }
  if (pr.images.length) { v.append(el("strong", null, "Images (" + pr.images.length + ")")); const g = el("div", "grid"); pr.images.forEach((im, i) => {
    const c = el("div", "img"); const b = el("button", "thumb"); b.type = "button"; const img = new Image(); img.alt = im.title; img.referrerPolicy = "no-referrer"; img.src = im.thumb; img.className = "thumb"; img.style.pointerEvents = "none"; b.append(img); b.onclick = () => { setVis("images"); openImage(im); };
    const cap = el("div", "cap"); cap.append(el("b", null, im.title)); const rm = el("button", "btn small", "Remove"); rm.type = "button"; rm.onclick = () => { pr.images.splice(i, 1); save("images"); renderPins(); }; cap.append(rm); c.append(b, cap); g.append(c); }); v.append(g); }
}

/* ============ BIBLIOGRAPHY ============ */
let bibStyle = "apa";
function renderBib(){
  const v = $("vt-bib"); v.replaceChildren(); const pr = P(); if (!pr) return;
  const row = el("div", "row");
  [["apa", "APA 7"], ["mla", "MLA 9"], ["chicago", "Chicago"], ["bib", "BibTeX"]].forEach(([k, lab]) => { const b = el("button", "btn small", lab); b.type = "button"; b.setAttribute("aria-pressed", k === bibStyle ? "true" : "false"); b.onclick = () => { bibStyle = k; renderBib(); }; row.append(b); });
  v.append(row);
  if (!pr.papers.length) { v.append(el("div", "empty", "Pin papers (📌 Pin) and your bibliography builds itself here.")); return; }
  const sorted = pr.papers.slice().sort((a, b) => (a.authors[0] ? a.authors[0].family : a.title).localeCompare(b.authors[0] ? b.authors[0].family : b.title, undefined, { sensitivity: "base" }));
  const text = sorted.map(p => cite(p, bibStyle)).join("\n\n");
  const cp = el("button", "btn small primary", "Copy all (" + sorted.length + ")"); cp.type = "button"; cp.onclick = () => copyText(text, cp);
  v.append(cp, el("pre", "bibtext", text), el("div", "tiny muted", "Sorted A to Z by first author. Made automatically from each paper’s data, so check it against your style guide."));
}

/* ============ PROJECTS ============ */
function renderProjects(){
  const s = $("projSel"); s.replaceChildren();
  if (ME) projList.forEach(p => { const o = el("option", null, p.name); o.value = p.id; s.append(o); });
  else Object.keys(S.projects).forEach(id => { const o = el("option", null, S.projects[id].name); o.value = id; s.append(o); });
  s.value = S.cur;
}
async function openProjectFromServer(id){
  await waitSaved(); const p = await api("GET", "/api/projects/" + id); S.cur = id; S.projects[id] = p;
  const e = projList.find(x => x.id === id); if (e) e.name = p.name; renderProjects(); loadProject();
}
$("projSel").onchange = async () => {
  const id = $("projSel").value;
  if (!ME) { S.cur = id; save(); loadProject(); return; }
  try { await openProjectFromServer(id); } catch (e) { alert(e.message); $("projSel").value = S.cur; }
};
$("newProj").onclick = async () => {
  const n = (prompt("Name of the new project (a subject or assignment):") || "").trim().slice(0, 60); if (!n) return;
  if (!ME) { const id = "g" + Date.now(); S.projects[id] = blankProject(n); S.cur = id; save(); renderProjects(); loadProject(); return; }
  try { await waitSaved(); const p = await api("POST", "/api/projects", { name: n }); projList.push({ id: p.id, name: p.name }); S.cur = p.id; S.projects[p.id] = p; renderProjects(); loadProject(); } catch (e) { alert(e.message); }
};
function loadProject(){ const pr = P(); $("notes").value = pr.notes || ""; renderPins(); renderCards(); quizIdx = -1; renderQuiz(); }

/* ============ ACCOUNT ============ */
function drawAuthBtn(){ $("authBtn").textContent = ME ? "👤 " + ME.username : "Log in"; $("packBtn").textContent = packLabel(); if (!ME) setSaveState("Saved in this browser only"); else setSaveState("Saved ✓"); }
const packLabel = () => ME ? "⬇ Study pack (.zip)" : "⬇ Study pack (.html)";
async function startLoggedIn(user){
  ME = user; dirty.clear();
  const l = (await api("GET", "/api/projects")).projects; projList = l.map(x => ({ id: x.id, name: x.name }));
  if (guestHasData() && confirm("You have projects saved in this browser as a guest. Copy them into your account?")) await importGuest();
  S = { cur: "", projects: {}, goal: S.goal || "" };
  const first = projList[0]; await openProjectFromServer(first.id); drawAuthBtn();
}
async function importGuest(){
  let o; try { o = JSON.parse(localStorage.getItem(KEY)); } catch { return; }
  for (const gp of Object.values(o.projects || {})) {
    if (!((gp.papers||[]).length || (gp.images||[]).length || (gp.cards||[]).length || (gp.notes||"").trim())) continue;
    const p = await api("POST", "/api/projects", { name: gp.name || "Imported project" });
    await api("PUT", "/api/projects/" + p.id, { papers: gp.papers || [], images: gp.images || [], cards: gp.cards || [], notes: gp.notes || "" });
    projList.push({ id: p.id, name: p.name });
  }
  try { localStorage.removeItem(KEY); } catch {}
}
const dlg = id => $(id);
$("authBtn").onclick = () => { if (ME) { $("acctName").textContent = "Logged in as " + ME.username + (ME.admin ? " (admin)" : ""); $("acErr").textContent = ""; $("acPass").value = ""; dlg("acctDlg").showModal(); } else { $("auErr").textContent = ""; dlg("authDlg").showModal(); $("auUser").focus(); } };
$("auCancel").onclick = () => dlg("authDlg").close();
$("acClose").onclick = () => dlg("acctDlg").close();
async function authSubmit(path){
  const u = $("auUser").value, p = $("auPass").value; $("auErr").textContent = "";
  try { const r = await api("POST", path, { username: u, password: p }); dlg("authDlg").close(); $("auPass").value = ""; await startLoggedIn(r.user); } catch (e) { $("auErr").textContent = e.message; }
}
$("authForm").addEventListener("submit", ev => { ev.preventDefault(); authSubmit("/api/login"); });
$("auReg").onclick = () => authSubmit("/api/register");
$("acLogout").onclick = async () => { try { await waitSaved(); await api("POST", "/api/logout", {}); } catch {} location.reload(); };
$("acDelete").onclick = async () => {
  if (!confirm("Delete your account and everything in it? This cannot be undone.")) return;
  try { await api("DELETE", "/api/me", { password: $("acPass").value }); location.reload(); } catch (e) { $("acErr").textContent = e.message; }
};

/* ============ STUDY PACK ============ */
async function downloadZip(){
  const btn = $("packBtn"); btn.disabled = true; btn.textContent = "Building…";
  try {
    await waitSaved(); const r = await fetch("/api/projects/" + S.cur + "/pack.zip", { credentials: "same-origin" });
    if (!r.ok) { let m = "Error " + r.status; try { m = (await r.json()).error || m; } catch {} throw new Error(m); }
    const b = await r.blob(); const a = document.createElement("a"); a.href = URL.createObjectURL(b);
    const cd = r.headers.get("Content-Disposition") || ""; a.download = (cd.match(/filename="([^"]+)"/) || [0, "study-pack.zip"])[1];
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (e) { alert(e.message); } finally { btn.disabled = false; btn.textContent = packLabel(); }
}

/* ============ NOTES ============ */
$("notes").addEventListener("input", () => { P().notes = $("notes").value; save("notes"); });
$("notes").addEventListener("paste", e => {
  if (!$("autoSrc").checked || !current) return; const txt = (e.clipboardData || window.clipboardData).getData("text"); if (!txt) return;
  e.preventDefault(); const ta = $("notes"); const add = txt.replace(/\s+$/, "") + " " + shortSrc(current) + "\n";
  const a = ta.selectionStart, b = ta.selectionEnd; ta.value = ta.value.slice(0, a) + add + ta.value.slice(b); ta.selectionStart = ta.selectionEnd = a + add.length;
  P().notes = ta.value; save("notes"); $("notesMsg").textContent = "Added source " + shortSrc(current) + " from the open paper. Check that the text really came from it.";
});
function addQuote(){
  const s = selText(); if (!s) { alert("Select some text first."); return; }
  const ta = $("notes"); ta.value += (ta.value && !ta.value.endsWith("\n") ? "\n" : "") + "“" + s + "” " + (current ? shortSrc(current) : "(source?)") + "\n"; P().notes = ta.value; save("notes");
  setTool("notes"); $("notesMsg").textContent = "Quote added."; 
}
$("addQuote").onclick = addQuote;
$("copyNotes").onclick = () => copyText($("notes").value, $("copyNotes"));

/* ============ FLASHCARDS (review boxes) ============ */
/* Each card sits in box 1 to 5. A card you know moves up a box and comes back later; a card you miss
   goes back to box 1. Fixed rules, no AI. "due" is a day number. */
const GAPS = [0, 1, 2, 4, 8, 16];     // days until the card is due again, by box
const today = () => Math.floor(Date.now() / 86400000);
let quizIdx = -1, showBack = false, review = null;
const isDue = c => (c.due || 0) <= today();
function renderCards(){
  const cs = P().cards, n = cs.length, d = cs.filter(isDue).length;
  $("cardCount").textContent = n + (n === 1 ? " card" : " cards") + (n ? ", " + d + " due" : "");
  $("reviewStart").textContent = "Review due (" + d + ")";
}
$("cardAdd").onclick = () => { const f = $("cf").value.trim(), b = $("cb").value.trim(); if (!f || !b) { alert("Fill in both the front and the back."); return; } P().cards.push({ f, b, box: 1, due: 0 }); save("cards"); $("cf").value = ""; $("cb").value = ""; renderCards(); renderQuiz(); };
$("cardSel").onclick = () => { const s = selText(); if (s) $("cf").value = s.slice(0, 300); else alert("Select text in the reader first."); };
function renderQuiz(){
  const q = $("quiz"); q.replaceChildren(); const cs = P().cards;
  if (!cs.length) { q.append(el("div", "empty pad8", "No cards yet.")); return; }
  if (review) {
    if (review.pos >= review.queue.length) {
      const boxes = [1, 2, 3, 4, 5].map(k => "box " + k + ": " + cs.filter(c => (c.box || 1) === k).length).join(" · ");
      q.append(el("div", "empty pad8", "Review done. Cards you knew will come back later; missed ones come back today."), el("div", "tiny muted", boxes)); review = null; renderCards(); return;
    }
    const c = cs[review.queue[review.pos]]; const b = el("button", "flip", showBack ? c.b : c.f); b.type = "button"; b.setAttribute("aria-label", showBack ? "Back of card" : "Front of card. Press to flip.");
    b.onclick = () => { showBack = !showBack; renderQuiz(); }; q.append(b);
    q.append(el("div", "tiny muted", "Card " + (review.pos + 1) + " of " + review.queue.length + " · box " + (c.box || 1)));
    if (showBack) { const r = el("div", "rate"); const no = el("button", "btn small", "Not yet"); no.type = "button"; const yes = el("button", "btn small primary", "I knew it"); yes.type = "button";
      no.onclick = () => gradeCard(c, false); yes.onclick = () => gradeCard(c, true); r.append(no, yes); q.append(r); }
    return;
  }
  if (quizIdx < 0) { q.append(el("div", "empty pad8", cs.length + " cards. Press Review due to practise the ones that are ready, or Shuffle all.")); return; }
  const c = cs[quizIdx % cs.length]; const b = el("button", "flip", showBack ? c.b : c.f); b.type = "button"; b.setAttribute("aria-label", showBack ? "Back of card. Press to see the front." : "Front of card. Press to flip.");
  b.onclick = () => { showBack = !showBack; renderQuiz(); }; q.append(b);
  const r = el("div", "row"); r.append(el("span", "tiny muted", "Card " + ((quizIdx % cs.length) + 1) + " of " + cs.length));
  const nx = el("button", "btn small", "Next"); nx.type = "button"; nx.onclick = () => { quizIdx++; showBack = false; renderQuiz(); }; r.append(nx); q.append(r);
}
function gradeCard(c, knew){
  c.box = knew ? Math.min(5, (c.box || 1) + 1) : 1; c.due = today() + (knew ? GAPS[c.box] : 0); save("cards");
  if (!knew && !review.again.has(review.queue[review.pos])) { review.again.add(review.queue[review.pos]); review.queue.push(review.queue[review.pos]); }  // see a missed card once more this session
  review.pos++; showBack = false; renderCards(); renderQuiz();
}
$("reviewStart").onclick = () => { const cs = P().cards; const q = cs.map((c, i) => i).filter(i => isDue(cs[i])); if (!q.length) { $("quiz").replaceChildren(el("div", "empty pad8", "Nothing is due. Come back later, or press Shuffle all.")); return; } quizIdx = -1; review = { queue: q, pos: 0, again: new Set() }; showBack = false; renderQuiz(); };
$("quizStart").onclick = () => { if (!P().cards.length) return; review = null; const cs = P().cards; for (let i = cs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cs[i], cs[j]] = [cs[j], cs[i]]; } save("cards"); quizIdx = 0; showBack = false; renderQuiz(); };
$("cardList").onclick = () => { const w = $("cardsAll"); if (w.childElementCount) { w.replaceChildren(); return; } P().cards.forEach((c, i) => { const d = el("div", "card"); d.append(el("b", null, c.f), el("div", "muted", c.b), el("div", "tiny muted", "Box " + (c.box || 1) + (isDue(c) ? " · due now" : " · due in " + ((c.due || 0) - today()) + " day(s)"))); const rm = el("button", "btn small", "Delete"); rm.type = "button"; rm.onclick = () => { P().cards.splice(i, 1); save("cards"); w.replaceChildren(); $("cardList").onclick(); renderCards(); renderQuiz(); }; d.append(rm); w.append(d); }); };

/* ============ TIMER (kept in step across open tabs) ============ */
let tEnd = 0, tLeft = 25 * 60, tRun = null, tOwner = false;
const chan = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("studydesk-timer") : null;
const say = m => { try { if (chan) chan.postMessage(m); } catch {} };
const fmt = s => String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
function tick(){ tLeft = Math.max(0, Math.round((tEnd - Date.now()) / 1000)); $("clock").textContent = fmt(tLeft); document.title = (tRun ? fmt(tLeft) + " · " : "") + "StudyDesk"; if (tLeft <= 0) { clearInterval(tRun); tRun = null; if (tOwner) chime(); $("tInfo").textContent = "Time is up. Take a short break, then start again."; document.title = "StudyDesk"; } }
function chime(){ try { const a = new (window.AudioContext || window.webkitAudioContext)(); [0, .25, .5].forEach(d => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; o.connect(g); g.connect(a.destination); g.gain.setValueAtTime(.15, a.currentTime + d); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + d + .2); o.start(a.currentTime + d); o.stop(a.currentTime + d + .22); }); } catch {} }
function timerStart(end, owner){ clearInterval(tRun); tOwner = owner; tEnd = end; tRun = setInterval(tick, 500); tick(); $("tInfo").textContent = (S.goal ? "Goal: " + S.goal : "") + (lastQuery ? " · Topic: " + lastQuery : ""); }
function timerPause(){ if (!tRun) return; clearInterval(tRun); tRun = null; tick(); document.title = "StudyDesk"; }
function timerReset(){ clearInterval(tRun); tRun = null; tLeft = +$("tMode").value * 60; $("clock").textContent = fmt(tLeft); document.title = "StudyDesk"; }
$("tStart").onclick = () => { if (tRun) return; if (tLeft <= 0) tLeft = +$("tMode").value * 60; const end = Date.now() + tLeft * 1000; timerStart(end, true); say({ t: "start", end, mode: $("tMode").value }); };
$("tPause").onclick = () => { if (tRun) { timerPause(); say({ t: "pause", left: tLeft }); } };
$("tReset").onclick = () => { timerReset(); say({ t: "reset", mode: $("tMode").value }); };
$("tMode").onchange = () => $("tReset").onclick();
if (chan) chan.onmessage = e => { const m = e.data || {};
  if (m.t === "start") { $("tMode").value = m.mode; timerStart(m.end, false); }
  else if (m.t === "pause") { timerPause(); tLeft = m.left; $("clock").textContent = fmt(tLeft); }
  else if (m.t === "reset") { $("tMode").value = m.mode; timerReset(); } };
$("goal").addEventListener("input", () => { S.goal = $("goal").value; saveLocalPrefs(); });

/* ============ UNITS ============ */
const UNITS = {
  Length: { m: 1, km: 1000, cm: .01, mm: .001, µm: 1e-6, nm: 1e-9, in: .0254, ft: .3048, yd: .9144, mi: 1609.344, "light-year": 9.4607304725808e15, AU: 1.495978707e11 },
  Mass: { kg: 1, g: .001, mg: 1e-6, µg: 1e-9, t: 1000, lb: .45359237, oz: .028349523125 },
  Time: { s: 1, ms: .001, min: 60, h: 3600, day: 86400, week: 604800, year: 31557600 },
  Pressure: { Pa: 1, kPa: 1000, MPa: 1e6, bar: 1e5, atm: 101325, mmHg: 133.322387415, psi: 6894.757293168 },
  Energy: { J: 1, kJ: 1000, cal: 4.184, kcal: 4184, eV: 1.602176634e-19, kWh: 3.6e6, BTU: 1055.05585262 },
  Volume: { L: 1, mL: .001, "m³": 1000, "cm³": .001, gal: 3.785411784, "fl oz": .0295735295625 },
  Data: { bit: .125, B: 1, KB: 1000, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: 1048576, GiB: 1073741824 },
  Temperature: { "°C": 1, "°F": 1, K: 1 }
};
const SI = { "yotta Y": 24, "zetta Z": 21, "exa E": 18, "peta P": 15, "tera T": 12, "giga G": 9, "mega M": 6, "kilo k": 3, "(none)": 0, "milli m": -3, "micro µ": -6, "nano n": -9, "pico p": -12, "femto f": -15 };
UNITS["SI prefix"] = Object.fromEntries(Object.entries(SI).map(([k, e]) => [k, Math.pow(10, e)]));
function convTemp(v, f, t){ let c = f === "°C" ? v : f === "°F" ? (v - 32) * 5 / 9 : v - 273.15; return t === "°C" ? c : t === "°F" ? c * 9 / 5 + 32 : c + 273.15; }
function fmtNum(x){ if (!isFinite(x)) return "—"; const a = Math.abs(x); if (a !== 0 && (a >= 1e9 || a < 1e-4)) return x.toExponential(4); return String(+x.toPrecision(8)); }
function unitInit(){
  const c = $("uCat"); Object.keys(UNITS).forEach(k => c.append(Object.assign(el("option", null, k), { value: k }))); c.onchange = unitFill; unitFill();
  ["uVal", "uFrom", "uTo"].forEach(i => $(i).addEventListener("input", unitCalc));
}
function unitFill(){ const u = Object.keys(UNITS[$("uCat").value]); ["uFrom", "uTo"].forEach((id, n) => { const s = $(id); s.replaceChildren(); u.forEach(k => s.append(Object.assign(el("option", null, k), { value: k }))); s.value = u[Math.min(n, u.length - 1)]; }); unitCalc(); }
function unitCalc(){
  const cat = $("uCat").value, f = $("uFrom").value, t = $("uTo").value, raw = $("uVal").value; const v = parseFloat(raw);
  if (raw === "" || isNaN(v)) { $("uOut").textContent = "—"; return; }
  const r = cat === "Temperature" ? convTemp(v, f, t) : v * UNITS[cat][f] / UNITS[cat][t];
  $("uOut").textContent = fmtNum(r) + " " + t;
  $("uNote").textContent = cat === "Data" ? "KB, MB, GB use 1000. KiB, MiB, GiB use 1024." : cat === "Temperature" ? "" : cat === "Energy" ? "cal = thermochemical calorie. kcal is the food “Calorie”." : "";
}

/* ============ FORMULAS ============ */
const FORMULAS = [
  { n: "Speed = distance ÷ time", v: [["v", "speed", "m/s"], ["d", "distance", "m"], ["t", "time", "s"]], f: { v: x => x.d / x.t, d: x => x.v * x.t, t: x => x.d / x.v } },
  { n: "Density = mass ÷ volume", v: [["ρ", "density", "kg/m³"], ["m", "mass", "kg"], ["V", "volume", "m³"]], f: { "ρ": x => x.m / x.V, m: x => x["ρ"] * x.V, V: x => x.m / x["ρ"] } },
  { n: "Force = mass × acceleration", v: [["F", "force", "N"], ["m", "mass", "kg"], ["a", "acceleration", "m/s²"]], f: { F: x => x.m * x.a, m: x => x.F / x.a, a: x => x.F / x.m } },
  { n: "Pressure = force ÷ area", v: [["P", "pressure", "Pa"], ["F", "force", "N"], ["A", "area", "m²"]], f: { P: x => x.F / x.A, F: x => x.P * x.A, A: x => x.F / x.P } },
  { n: "Work = force × distance", v: [["W", "work", "J"], ["F", "force", "N"], ["d", "distance", "m"]], f: { W: x => x.F * x.d, F: x => x.W / x.d, d: x => x.W / x.F } },
  { n: "Power = work ÷ time", v: [["P", "power", "W"], ["W", "work", "J"], ["t", "time", "s"]], f: { P: x => x.W / x.t, W: x => x.P * x.t, t: x => x.W / x.P } },
  { n: "Ohm’s law: V = I × R", v: [["V", "voltage", "V"], ["I", "current", "A"], ["R", "resistance", "Ω"]], f: { V: x => x.I * x.R, I: x => x.V / x.R, R: x => x.V / x.I } },
  { n: "Kinetic energy = ½ × m × v²", v: [["E", "energy", "J"], ["m", "mass", "kg"], ["v", "speed", "m/s"]], f: { E: x => .5 * x.m * x.v * x.v, m: x => 2 * x.E / (x.v * x.v), v: x => Math.sqrt(2 * x.E / x.m) } },
  { n: "Percent change = (new − old) ÷ old × 100", v: [["c", "change", "%"], ["o", "old value", ""], ["w", "new value", ""]], f: { c: x => (x.w - x.o) / x.o * 100, w: x => x.o * (1 + x.c / 100), o: x => x.w / (1 + x.c / 100) } },
  { n: "Mean = sum ÷ count", v: [["x̄", "mean", ""], ["S", "sum", ""], ["n", "count", ""]], f: { "x̄": x => x.S / x.n, S: x => x["x̄"] * x.n, n: x => x.S / x["x̄"] } }
];
function formulaInit(){
  const sel = $("fSel"); FORMULAS.forEach((f, i) => { const o = el("option", null, f.n); o.value = i; sel.append(o); }); sel.onchange = formulaFill; formulaFill();
  $("fSolve").onclick = formulaSolve;
}
function formulaFill(){
  const f = FORMULAS[+$("fSel").value], box = $("fVars"); box.replaceChildren(); $("fOut").textContent = "—"; $("fNote").textContent = "Leave exactly one box empty. Use SI units (metres, kilograms, seconds). The Units tab can convert first.";
  f.v.forEach(([k, name, unit]) => { const row = el("div", "fv"); const lab = el("label", null, k + " = " + name + (unit ? " (" + unit + ")" : "")); lab.setAttribute("for", "fv_" + k);
    const inp = el("input"); inp.type = "number"; inp.step = "any"; inp.id = "fv_" + k; inp.dataset.k = k; inp.addEventListener("keydown", e => { if (e.key === "Enter") formulaSolve(); }); row.append(lab, inp); box.append(row); });
}
function formulaSolve(){
  const f = FORMULAS[+$("fSel").value]; const ins = [...document.querySelectorAll("#fVars input")]; const empty = ins.filter(i => i.value.trim() === "");
  if (empty.length !== 1) { $("fOut").textContent = "—"; $("fNote").textContent = empty.length === 0 ? "All boxes are filled. Clear the one you want to find." : "Fill in all but one box. You left " + empty.length + " empty."; return; }
  const x = {}; for (const i of ins) if (i !== empty[0]) { const n = parseFloat(i.value); if (isNaN(n)) { $("fNote").textContent = "Use numbers only."; return; } x[i.dataset.k] = n; }
  const k = empty[0].dataset.k, r = f.f[k](x), unit = (f.v.find(v => v[0] === k) || [])[2] || "";
  if (!isFinite(r)) { $("fOut").textContent = "—"; $("fNote").textContent = "Cannot solve with these values (dividing by zero, or a square root of a negative number)."; return; }
  $("fOut").textContent = k + " = " + fmtNum(r) + (unit ? " " + unit : ""); $("fNote").textContent = f.n;
}

/* ============ CHOOSE TOOLS ============ */
const TOOLS = [["notes", "Notes"], ["cards", "Flashcards"], ["timer", "Timer"], ["units", "Units"], ["formulas", "Formulas"], ["grades", "Grades"]];
let hiddenTools = []; try { hiddenTools = JSON.parse(localStorage.getItem("studydesk_hidden_tools") || "[]").filter(k => TOOLS.some(t => t[0] === k)); } catch {}
function applyTools(){
  document.querySelectorAll("[data-tl]").forEach(b => { b.hidden = hiddenTools.includes(b.dataset.tl); });
  const cur = document.querySelector(".tool.on"); if (!cur || hiddenTools.includes(cur.id.replace("tl-", ""))) { const first = TOOLS.find(t => !hiddenTools.includes(t[0])); if (first) setTool(first[0]); }
}
function toolsPanel(){
  const p = $("toolsPanel"); p.replaceChildren(el("div", "tiny muted", "Tick the tools you want in this dock. You need at least one."));
  TOOLS.forEach(([k, lab]) => { const l = el("label", "nomargin"); const c = el("input"); c.type = "checkbox"; c.checked = !hiddenTools.includes(k);
    c.onchange = () => { if (!c.checked && TOOLS.length - hiddenTools.length <= 1) { c.checked = true; return; } hiddenTools = c.checked ? hiddenTools.filter(x => x !== k) : hiddenTools.concat(k);
      try { localStorage.setItem("studydesk_hidden_tools", JSON.stringify(hiddenTools)); } catch {} applyTools(); };
    l.append(c, document.createTextNode(" " + lab)); l.style.display = "block"; p.append(l); });
}
$("toolsCfg").onclick = () => { const p = $("toolsPanel"); p.hidden = !p.hidden; $("toolsCfg").setAttribute("aria-expanded", String(!p.hidden)); if (!p.hidden) toolsPanel(); };

/* ============ GRADES ============ */
let gRows = [{ n: "Quiz 1", s: 85, w: 20 }, { n: "Midterm", s: 78, w: 30 }, { n: "Final exam", s: "", w: 50 }];
let hRows = [{ n: "Math", d: 4 }, { n: "English", d: 2 }];
function numOrNull(x){ const v = parseFloat(x); return isNaN(v) ? null : v; }
function gRender(){
  const tb = document.querySelector("#gTable tbody"); tb.replaceChildren();
  gRows.forEach((r, i) => {
    const tr = el("tr"); [["n", "text", "Item name"], ["s", "number", "Score %"], ["w", "number", "Weight %"]].forEach(([k, type, lab]) => {
      const td = el("td"); const inp = el("input"); inp.type = type; inp.value = r[k]; inp.setAttribute("aria-label", lab + " row " + (i + 1)); if (type === "number") { inp.min = 0; inp.max = 100; inp.step = "any"; }
      inp.addEventListener("input", () => { r[k] = inp.value; gCalc(); }); td.append(inp); tr.append(td); });
    const td = el("td"); const rm = el("button", "btn small", "✕"); rm.type = "button"; rm.setAttribute("aria-label", "Remove row " + (i + 1)); rm.onclick = () => { gRows.splice(i, 1); gRender(); }; td.append(rm); tr.append(td); tb.append(tr);
  });
  gCalc();
}
function gCalc(){
  let doneW = 0, pts = 0, totW = 0, missW = 0;
  gRows.forEach(r => { const w = numOrNull(r.w) || 0; totW += w; const s = numOrNull(r.s); if (s == null) missW += w; else { doneW += w; pts += s * w / 100; } });
  const o = $("gOut"); o.replaceChildren();
  if (doneW === 0) { o.append(el("div", "muted", "Enter at least one score and its weight.")); $("gNeed").textContent = ""; return; }
  o.append(el("div", "big", fmtNum(+(pts / doneW * 100).toFixed(2)) + "%"), el("div", "tiny muted", "Weighted grade so far, counting " + fmtNum(doneW) + "% of the course" + (totW !== 100 ? ". Your weights add up to " + fmtNum(totW) + "%, not 100%." : ".")));
  const T = numOrNull($("gTarget").value);
  if (T == null) { $("gNeed").textContent = ""; return; }
  if (missW <= 0) { $("gNeed").textContent = "All items are scored. Final: " + fmtNum(+(pts * 100 / totW).toFixed(2)) + "%."; return; }
  const need = (T * totW / 100 - pts) / (missW / 100); const t = fmtNum(+need.toFixed(1));
  $("gNeed").textContent = need > 100 ? "Needs " + t + "% on the remaining work (" + fmtNum(missW) + "% of the course), which is above 100." : need <= 0 ? "You already reach the target." : "Needs " + t + "% average on the remaining " + fmtNum(missW) + "% of the course.";
}
$("gAdd").onclick = () => { gRows.push({ n: "", s: "", w: "" }); gRender(); }; $("gTarget").addEventListener("input", gCalc);
function hRender(){
  const tb = document.querySelector("#hTable tbody"); tb.replaceChildren();
  hRows.forEach((r, i) => { const tr = el("tr"); const a = el("td"), b = el("td"), c = el("td"); const n = el("input"); n.type = "text"; n.value = r.n; n.setAttribute("aria-label", "Subject " + (i + 1)); n.oninput = () => { r.n = n.value; hCalc(); };
    const d = el("input"); d.type = "number"; d.min = 1; d.max = 5; d.value = r.d; d.setAttribute("aria-label", "Difficulty 1 to 5, subject " + (i + 1)); d.oninput = () => { r.d = d.value; hCalc(); };
    const rm = el("button", "btn small", "✕"); rm.type = "button"; rm.setAttribute("aria-label", "Remove subject " + (i + 1)); rm.onclick = () => { hRows.splice(i, 1); hRender(); };
    a.append(n); b.append(d); c.append(rm); tr.append(a, b, c); tb.append(tr); }); hCalc();
}
function hCalc(){
  const tot = numOrNull($("hTotal").value) || 0; const w = hRows.map(r => Math.max(0, Math.min(5, numOrNull(r.d) || 0))); const sum = w.reduce((a, b) => a + b, 0); const o = $("hOut"); o.replaceChildren();
  if (!sum || !tot) { o.append(el("div", "muted", "Add hours and at least one subject with a difficulty from 1 to 5.")); return; }
  hRows.forEach((r, i) => o.append(el("div", null, (r.n || "Subject " + (i + 1)) + ": " + fmtNum(+(tot * w[i] / sum).toFixed(1)) + " h")));
}
$("hAdd").onclick = () => { hRows.push({ n: "", d: 3 }); hRender(); }; $("hTotal").addEventListener("input", hCalc);

/* ============ OFFLINE STUDY PACK (one .html file) ============ */
async function toDataUrl(url){
  try { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 10000); const r = await fetch(url, { signal: ac.signal }); clearTimeout(t); if (!r.ok) return ""; const b = await r.blob(); if (b.size > 1.5e6) return ""; return await new Promise(res => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.onerror = () => res(""); f.readAsDataURL(b); }); } catch { return ""; }
}
async function buildPack(){
  const pr = P(); const btn = $("packBtn"); btn.disabled = true; btn.textContent = "Building…";
  try {
    const imgs = []; let failed = 0;
    for (const im of pr.images) { const d = await toDataUrl(im.thumb); if (!d) failed++; imgs.push({ im, d }); }
    const papers = pr.papers.slice().sort((a, b) => (a.authors[0] ? a.authors[0].family : a.title).localeCompare(b.authors[0] ? b.authors[0].family : b.title));
    const body = [];
    body.push("<h1>" + esc(pr.name) + "</h1><p class='m'>Study pack made " + esc(new Date().toLocaleDateString()) + " with StudyDesk. Works offline. Check every source and your style guide before you submit.</p>");
    body.push("<h2>Reading summaries</h2>");
    if (!papers.length) body.push("<p>No pinned papers.</p>");
    papers.forEach(p => { const ss = sentences(p.abstract || ""); const keys = pickKeys(ss, 3);
      body.push("<div class='c'><h3>" + esc(p.title) + "</h3><p class='m'>" + esc(authorLine(p, 8)) + " · " + esc(p.year || "n.d.") + (p.venue ? " · " + esc(p.venue) : "") + "</p><p>" +
        (ss.length ? ss.map((s, i) => keys.has(i) ? "<mark>" + esc(s) + "</mark>" : esc(s)).join(" ") : "<i>No abstract available.</i>") + "</p></div>"); });
    body.push("<h2>Images</h2>"); if (!imgs.length) body.push("<p>No pinned images.</p>");
    imgs.forEach(({ im, d }) => body.push("<figure>" + (d ? "<img alt='" + esc(im.title) + "' src='" + esc(d) + "'>" : "<p class='m'>[Image not saved offline. See source link.]</p>") + "<figcaption>" + esc(attribution(im)) + "</figcaption></figure>"));
    body.push("<h2>Notes</h2><pre>" + esc(pr.notes || "(empty)") + "</pre>");
    body.push("<h2>Flashcards</h2>" + (pr.cards.length ? "<div id='fc'></div><p><button onclick='nx()'>Next card</button> <button onclick='sh()'>Shuffle</button></p>" : "<p>No flashcards.</p>"));
    body.push("<h2>Works Cited (APA, A to Z)</h2><ol>" + papers.map(p => "<li>" + esc(cite(p, "apa")) + "</li>").join("") + "</ol>");
    const cardsJson = JSON.stringify(pr.cards).replace(/</g, "\\u003c");
    const html = "<!doctype html><html lang='en'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>" + esc(pr.name) + " – study pack</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:auto;padding:16px;color:#1f2328}.m{color:#5f6670;font-size:14px}.c{border:1px solid #ddd;border-radius:8px;padding:8px 12px;margin:8px 0}mark{background:#fff1a8}img{max-width:100%}pre{white-space:pre-wrap;background:#f4f1ea;padding:8px;border-radius:6px}#fc{border:1px solid #bbb;border-radius:10px;min-height:90px;padding:14px;cursor:pointer;text-align:center;font-size:18px}</style><body>" + body.join("") +
      "<script>var C=" + cardsJson + ",i=0,b=false;function r(){var f=document.getElementById('fc');if(f&&C.length)f.textContent=b?C[i].b:C[i].f}function nx(){i=(i+1)%C.length;b=false;r()}function sh(){for(var k=C.length-1;k>0;k--){var j=Math.floor(Math.random()*(k+1));var t=C[k];C[k]=C[j];C[j]=t}i=0;b=false;r()}var f=document.getElementById('fc');if(f){f.onclick=function(){b=!b;r()};r()}<\/script></body></html>";
    const blob = new Blob([html], { type: "text/html" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = (pr.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "study") + "-pack.html"; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    if (failed) alert(failed + " image(s) could not be saved offline (the image host blocked it). Their credit lines are still in the pack.");
  } finally { btn.disabled = false; btn.textContent = packLabel(); }
}


$("packBtn").onclick = () => ME ? downloadZip() : buildPack();

/* ============ INIT ============ */
(async function init(){
  try { S.goal = localStorage.getItem("studydesk_goal") || ""; } catch {}
  guestLoad(); renderProjects(); loadProject(); unitInit(); formulaInit(); applyTools(); gRender(); hRender(); $("goal").value = S.goal || ""; setMobile("read"); drawAuthBtn();
  try {
    const m = await api("GET", "/api/me"); CSRF = m.csrf;
    if (m.user) { await startLoggedIn(m.user); }
  } catch (e) { setSaveState("Server not reachable", true); }
})();
