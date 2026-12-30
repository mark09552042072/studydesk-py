/* Citation formatters. Same code as the workspace (app.js), so both give the same text. */
(function () {
  "use strict";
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
  window.SDCite = { cite: cite, doiUrl: doiUrl };
})();

/* Image credit line, same as the workspace. */
(function () {
  "use strict";
  function attribution(im){
  return "“" + im.title + "”" + (im.creator && im.creator !== "Unknown" ? " by " + im.creator : "") + (im.year ? ", " + im.year : "") + ". " + im.license + ". Source: " + im.src + (im.page ? ". " + im.page : "") + ".";
}
  window.SDCite.attribution = attribution;
})();
