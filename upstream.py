"""Talks to the four open sources, cleans their answers into one shape and caches them.

Papers: Sturch search (OpenAlex + arXiv + Crossref).  Images: Pixabay + Openverse + NASA Image and Video Library.
Nothing here writes or rewrites text with AI. Text is only cleaned (tags removed) and merged.
"""
import json
import os
import re
import secrets
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from urllib.parse import quote, urlparse

import requests

from db import now

TIMEOUT = 10
MAX_BYTES = 3_000_000
CACHE_SECONDS = 3600
PAPER_LIMIT = 15
IMAGE_LIMIT = 24
OA_SELECT = ("id,doi,display_name,publication_year,authorships,cited_by_count,open_access,"
             "abstract_inverted_index,primary_location,referenced_works,related_works,type")


def _ua():
    mail = os.environ.get("CONTACT_EMAIL", "").strip()
    return "StudyDesk/1.0 (student project" + (f"; mailto:{mail}" if mail else "") + ")"


def get_json(url, params=None):
    """GET a JSON document with a timeout and a size limit. Tests replace this function."""
    r = requests.get(url, params=params, timeout=TIMEOUT, headers={"User-Agent": _ua(), "Accept": "application/json"}, stream=True)
    try:
        r.raise_for_status()
        data = r.raw.read(MAX_BYTES + 1, decode_content=True)
        if len(data) > MAX_BYTES:
            raise ValueError("response too large")
        return json.loads(data)
    finally:
        r.close()


# ---------- cleaning helpers ----------
class _Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "template"):
            self.skip += 1

    def handle_endtag(self, tag):
        if tag in ("script", "style", "template") and self.skip:
            self.skip -= 1

    def handle_data(self, d):
        if not self.skip:
            self.parts.append(d)


def html_to_text(h):
    p = _Text()
    try:
        p.feed(str(h or ""))
        p.close()
    except Exception:
        return ""
    return re.sub(r"\s+", " ", "".join(p.parts)).strip()


def safe_url(u):
    try:
        x = urlparse(str(u or ""))
        return str(u) if x.scheme == "https" and x.netloc else ""
    except Exception:
        return ""


def inverted_to_text(ix):
    if not isinstance(ix, dict):
        return ""
    out = {}
    for w, pos in ix.items():
        if isinstance(pos, list):
            for i in pos:
                if isinstance(i, int) and 0 <= i < 5000:
                    out[i] = w
    return " ".join(out[i] for i in sorted(out))


_SUFFIX = re.compile(r"^(jr|sr|ii|iii|iv)\.?$", re.I)


def split_name(n):
    n = str(n or "").strip()
    if not n:
        return {"given": "", "family": ""}
    if "," in n:
        f, g = n.split(",", 1)
        return {"family": f.strip(), "given": g.strip()}
    p = n.split()
    suf = ""
    if len(p) > 2 and _SUFFIX.match(p[-1]):
        suf = " " + p.pop()
    fam = p.pop() + suf
    return {"given": " ".join(p), "family": fam}


def _s(x, n=500):
    return str(x or "")[:n]


# ---------- papers ----------
def from_openalex(w):
    doi = re.sub(r"^https?://doi\.org/", "", w.get("doi") or "", flags=re.I).lower()
    loc = w.get("primary_location") or {}
    src = loc.get("source") or {}
    oa = w.get("open_access") or {}
    pdf = safe_url(loc.get("pdf_url")) or safe_url(oa.get("oa_url"))
    ids = lambda k: [x.replace("https://openalex.org/", "") for x in (w.get(k) or []) if isinstance(x, str)][:40]
    return {
        "oa": (w.get("id") or "").replace("https://openalex.org/", ""), "doi": doi,
        "title": _s(html_to_text(w.get("display_name") or w.get("title") or "Untitled"), 400),
        "authors": [a for a in (split_name((x.get("author") or {}).get("display_name")) for x in (w.get("authorships") or [])[:60]) if a["family"]],
        "year": w.get("publication_year") or "", "venue": _s(src.get("display_name")), "cited": int(w.get("cited_by_count") or 0),
        "abstract": _s(inverted_to_text(w.get("abstract_inverted_index")), 6000), "pdf": pdf,
        "url": ("https://doi.org/" + doi) if doi else safe_url(loc.get("landing_page_url")),
        "refs": ids("referenced_works"), "related": ids("related_works"), "type": _s(w.get("type"), 40), "src": "OpenAlex",
    }


def from_crossref(w):
    doi = (w.get("DOI") or "").lower()
    dp = ((w.get("issued") or {}).get("date-parts") or [[None]])[0]
    yr = dp[0] if dp and dp[0] else ""
    return {
        "oa": "", "doi": doi, "title": _s(html_to_text((w.get("title") or ["Untitled"])[0]), 400),
        "authors": [{"given": _s(a.get("given"), 80), "family": _s(a.get("family") or a.get("name"), 120)} for a in (w.get("author") or [])[:60] if (a.get("family") or a.get("name"))],
        "year": yr, "venue": _s((w.get("container-title") or [""])[0]), "cited": int(w.get("is-referenced-by-count") or 0),
        "abstract": _s(html_to_text(w.get("abstract")), 6000), "pdf": "",
        "url": ("https://doi.org/" + doi) if doi else safe_url(w.get("URL")),
        "refs": [], "related": [], "type": _s(w.get("type"), 40), "src": "Crossref",
    }


def _norm_title(t):
    return re.sub(r"[^a-z0-9]+", " ", str(t or "").lower()).strip()


def merge_papers(lists):
    out, by_doi, by_title = [], {}, {}
    for p in [x for lst in lists for x in lst]:
        ex = (p["doi"] and by_doi.get(p["doi"])) or by_title.get(_norm_title(p["title"]))
        if ex:
            for k in ("abstract", "venue", "doi", "url"):
                if not ex[k] and p[k]:
                    ex[k] = p[k]
            if not ex["oa"] and p["oa"]:
                ex["oa"], ex["refs"], ex["related"] = p["oa"], p["refs"], p["related"]
            if not ex["pdf"] and p["pdf"]:
                ex["pdf"] = p["pdf"]
            if not ex["authors"] and p["authors"]:
                ex["authors"] = p["authors"]
            ex["cited"] = max(ex["cited"], p["cited"])
            if p["src"] not in ex["src"]:
                ex["src"] += " + " + p["src"]
            continue
        c = dict(p)
        out.append(c)
        if c["doi"]:
            by_doi[c["doi"]] = c
        by_title[_norm_title(c["title"])] = c
    return out


def _email_param():
    m = os.environ.get("CONTACT_EMAIL", "").strip()
    return {"mailto": m} if m else {}


# Search filters are Sturch's own (sturch/engine.py read_filters). StudyDesk names -> Sturch names:
#   from/to -> year_from/year_to, sort (match|recent|cited), kind (journal|review), where (title|abstract|both|fulltext),
#   oa -> oa_only, sources (openalex,arxiv,crossref), country (two-letter code, e.g. PH)
SORTS = {"match": "match", "recent": "recent", "cited": "cited"}
KINDS = {"journal", "review"}
WHERES = {"title", "abstract", "both", "fulltext"}
SOURCES = {"openalex", "arxiv", "crossref"}


def clean_filters(f):
    """Keep only values we understand; anything else is dropped."""
    f = f or {}
    out = {}
    for k in ("from", "to"):
        v = str(f.get(k) or "")
        if re.fullmatch(r"(19|20)\d\d", v):
            out[k] = v
    if out.get("from") and out.get("to") and out["from"] > out["to"]:
        out["from"], out["to"] = out["to"], out["from"]
    if f.get("sort") in SORTS and f["sort"] != "match":
        out["sort"] = f["sort"]
    if f.get("kind") in KINDS:
        out["kind"] = f["kind"]
    if f.get("where") in WHERES and f["where"] != "both":
        out["where"] = f["where"]
    if f.get("oa") in (True, "1", 1):
        out["oa"] = True
    src = [x for x in str(f.get("sources") or "").split(",") if x in SOURCES]
    if src and set(src) != SOURCES:
        out["sources"] = ",".join(sorted(set(src)))
    c = str(f.get("country") or "").upper()
    if re.fullmatch(r"[A-Z]{2}", c):
        out["country"] = c
    return out


def filter_key(f, page):
    return "|".join(k + "=" + str(f[k]) for k in sorted(f)) + "|p" + str(page)


def _sturch_paper(p):
    """One Sturch result -> the paper shape the whole StudyDesk uses."""
    oa_id = str(p.get("openalex_id") or "")
    oa_id = oa_id.replace("https://openalex.org/", "") if oa_id.startswith("https://openalex.org/") else ""
    doi = re.sub(r"^https?://doi\.org/", "", str(p.get("doi") or ""), flags=re.I).lower()
    src = str(p.get("data_source") or "").split(" ")[0]
    link = safe_url(re.sub(r"^http://", "https://", str(p.get("oa_url") or "")))
    m = p.get("match") or {}
    return {
        "oa": oa_id, "doi": doi, "title": _s(html_to_text(p.get("title") or "Untitled"), 400),
        "authors": [a for a in (split_name(x) for x in (p.get("authors") or [])[:60]) if a["family"]],
        "year": p.get("year") or "", "venue": _s(p.get("journal")), "cited": int(p.get("citations") or 0),
        "abstract": _s(p.get("abstract"), 6000), "pdf": link if p.get("is_oa") else "",
        "url": ("https://doi.org/" + doi) if doi else (link or ""), "refs": [], "related": [],
        "type": _s(p.get("type"), 40), "src": src or "OpenAlex",
        "match": {"level": _s(m.get("level"), 10), "label": _s(m.get("label"), 40), "reason": _s(m.get("reason"), 300)} if m else None,
        "via": _s(p.get("via"), 60), "missing": [_s(x, 40) for x in (p.get("missing") or [])[:8]],
    }


def search_papers(q, f=None, page=1):
    """Sturch's search (sturch/service.py). Returns the same answer shape the pages already use."""
    from sturch import service
    f = clean_filters(f)
    page = max(1, min(int(page or 1), 20))
    args = {"sources": f.get("sources", ""), "year_from": f.get("from"), "year_to": f.get("to"), "oa": "1" if f.get("oa") else "",
            "sort": f.get("sort", "match"), "field": f.get("where", "both"), "kind": f.get("kind", ""), "country": f.get("country", "")}
    r = service.run_search(q, page, args)
    papers = [_sturch_paper(p) for p in r["results"]]
    return {"papers": papers, "notes": list(r.get("source_notes") or []), "info": [x for x in [r.get("operators_note")] if x],
            "count": int(r.get("total") or 0), "sources": list(r.get("sources_used") or []), "page": page,
            "more": len(papers) >= 10 and not r.get("operators_note"), "did_you_mean": _s(r.get("did_you_mean"), 200),
            "relaxed": bool(r.get("relaxed")), "highlight": [_s(w, 40) for w in (r.get("highlight") or [])[:20]]}


# ---------- images ----------
def lic_class(name):
    n = str(name or "")
    if re.search(r"public domain|^pd\b|cc0|pdm", n, re.I):
        return "PD"
    if re.search(r"cc[- ]by[- ]sa", n, re.I):
        return "BY-SA"
    if re.search(r"cc[- ]by(?![- ]?(sa|nc|nd))", n, re.I):
        return "BY"
    return "other"


def _images_nasa(q, page=1):
    d = get_json("https://images-api.nasa.gov/search", {"q": q, "media_type": "image", "page_size": 12, "page": page})
    out = []
    for it in ((d.get("collection") or {}).get("items") or []):
        data = (it.get("data") or [None])[0]
        th = next((l for l in (it.get("links") or []) if l.get("render") == "image"), None)
        if not data or not th:
            continue
        thumb = safe_url(th.get("href"))
        if not thumb:
            continue
        nid = data.get("nasa_id")
        out.append({"src": "NASA Image and Video Library", "title": _s(html_to_text(data.get("title") or "NASA image"), 200),
                    "creator": _s(html_to_text(data.get("photographer") or data.get("secondary_creator") or data.get("center") or "NASA"), 200),
                    "year": str(data.get("date_created") or "")[:4], "license": "NASA media (generally not copyrighted; check NASA guidelines)", "lc": "PD",
                    "thumb": thumb, "full": thumb, "page": ("https://images.nasa.gov/details/" + quote(str(nid), safe="")) if nid else "", "w": 0, "h": 0})
    return out


# ---------- graph ----------
def fetch_works(ids):
    ids = [i for i in ids if re.fullmatch(r"W\d{3,12}", i)][:50]
    if not ids:
        return []
    d = get_json("https://api.openalex.org/works", {"filter": "openalex:" + "|".join(ids), "per-page": len(ids), "select": OA_SELECT, **_email_param()})
    return [from_openalex(w) for w in d["results"]]


def fetch_work(oa_id):
    if not re.fullmatch(r"W\d{3,12}", oa_id or ""):
        raise ValueError("bad id")
    return from_openalex(get_json("https://api.openalex.org/works/" + oa_id, {"select": OA_SELECT, **_email_param()}))


def graph(oa_id, each=10):
    center = fetch_work(oa_id)
    ref_ids = center["refs"][:each]
    rel_ids = [x for x in center["related"] if x not in ref_ids][:each]
    refs, rels, notes = [], [], []
    with ThreadPoolExecutor(max_workers=2) as ex:
        fr, fl = ex.submit(fetch_works, ref_ids), ex.submit(fetch_works, rel_ids)
        for fut, name, dest in ((fr, "referenced", refs), (fl, "related", rels)):
            try:
                dest.extend(fut.result(timeout=TIMEOUT + 5))
            except Exception:
                notes.append("Could not load " + name + " papers")
    return {"center": center, "refs": refs, "related": rels, "notes": notes}


# ---------- cache ----------
def cached(c, key, fn):
    """Return a stored answer younger than an hour, else run fn() and store it.
    Only complete answers (no source failed) are stored."""
    row = c.one("SELECT payload, created_at FROM search_cache WHERE cache_key = ?", (key,))
    if row and now() - row["created_at"] < CACHE_SECONDS:
        out = json.loads(row["payload"])
        out["cached"] = True
        return out
    out = fn()
    if not out.get("notes") and (out.get("papers") or out.get("images") or out.get("center")):
        c.run("INSERT INTO search_cache (cache_key, payload, created_at) VALUES (?, ?, ?) "
              "ON CONFLICT (cache_key) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at",
              (key, json.dumps(out), now()))
    out["cached"] = False
    if secrets.randbelow(50) == 0:
        c.run("DELETE FROM search_cache WHERE created_at < ?", (now() - 86400,))
    return out
