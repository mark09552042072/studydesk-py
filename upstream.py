"""Talks to the four open sources, cleans their answers into one shape and caches them.

Papers: OpenAlex + Crossref.  Images: Wikimedia Commons + NASA Image and Video Library.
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


FIELD_IDS = {str(i) for i in range(11, 37)}      # OpenAlex "fields" 11..36
OA_TYPES = {"article": "article", "preprint": "preprint", "review": "review", "book-chapter": "book-chapter"}
CR_TYPES = {"article": "journal-article", "preprint": "posted-content", "book-chapter": "book-chapter"}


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
    if f.get("sort") in ("new", "cited"):
        out["sort"] = f["sort"]
    if f.get("type") in OA_TYPES:
        out["type"] = f["type"]
    if str(f.get("field") or "") in FIELD_IDS:
        out["field"] = str(f["field"])
    if f.get("oa") in (True, "1", 1):
        out["oa"] = True
    if f.get("ft") in (True, "1", 1):
        out["ft"] = True
    return out


def filter_key(f, page):
    return "|".join(k + "=" + str(f[k]) for k in sorted(f)) + "|p" + str(page)


def _papers_openalex(q, f, page):
    flt = []
    if f.get("from"):
        flt.append("from_publication_date:" + f["from"] + "-01-01")
    if f.get("to"):
        flt.append("to_publication_date:" + f["to"] + "-12-31")
    if f.get("oa"):
        flt.append("is_oa:true")
    if f.get("type"):
        flt.append("type:" + OA_TYPES[f["type"]])
    if f.get("field"):
        flt.append("primary_topic.field.id:" + f["field"])
    params = {"per-page": PAPER_LIMIT, "page": page, "select": OA_SELECT, **_email_param()}
    if f.get("ft"):
        flt.append("fulltext.search:" + q.replace(",", " "))      # search inside the full text
    else:
        params["search"] = q
    if flt:
        params["filter"] = ",".join(flt)
    if f.get("sort") == "cited":
        params["sort"] = "cited_by_count:desc"
    elif f.get("sort") == "new":
        params["sort"] = "publication_date:desc"
    d = get_json("https://api.openalex.org/works", params)
    return {"items": [from_openalex(w) for w in d["results"]], "count": int((d.get("meta") or {}).get("count") or 0)}


def crossref_can_help(f):
    """Crossref cannot filter by field, open access or full text, so those use OpenAlex only."""
    return not (f.get("field") or f.get("oa") or f.get("ft") or f.get("type") in ("review",))


def _papers_crossref(q, f, page):
    flt = []
    if f.get("from"):
        flt.append("from-pub-date:" + f["from"])
    if f.get("to"):
        flt.append("until-pub-date:" + f["to"])
    if f.get("type"):
        flt.append("type:" + CR_TYPES[f["type"]])
    params = {"query": q, "rows": 10, "offset": (page - 1) * 10, "select": "DOI,title,author,issued,is-referenced-by-count,abstract,container-title,URL,type", **_email_param()}
    if flt:
        params["filter"] = ",".join(flt)
    if f.get("sort") == "cited":
        params.update(sort="is-referenced-by-count", order="desc")
    elif f.get("sort") == "new":
        params.update(sort="issued", order="desc")
    d = get_json("https://api.crossref.org/works", params)
    return {"items": [from_crossref(w) for w in d["message"]["items"]], "count": int(d["message"].get("total-results") or 0)}


def _run_two(fa, na, fb, nb):
    """Run two lookups at the same time. A failure of one becomes a note, not a crash."""
    notes, res = [], []
    with ThreadPoolExecutor(max_workers=2) as ex:
        futs = [(ex.submit(fa), na), (ex.submit(fb), nb)]
        for f, name in futs:
            try:
                res.append(f.result(timeout=TIMEOUT + 5))
            except Exception:
                notes.append(name + " did not answer")
    return res, notes


def search_papers(q, f=None, page=1):
    f = clean_filters(f)
    page = max(1, min(int(page or 1), 20))
    jobs = [(lambda: _papers_openalex(q, f, page), "OpenAlex")]
    skipped = ""
    if crossref_can_help(f):
        jobs.append((lambda: _papers_crossref(q, f, page), "Crossref"))
    else:
        skipped = "Crossref skipped: it cannot use these filters."
    notes, res = [], []
    with ThreadPoolExecutor(max_workers=2) as ex:
        futs = [(ex.submit(fn), name) for fn, name in jobs]
        for fut, name in futs:
            try:
                res.append((name, fut.result(timeout=TIMEOUT + 5)))
            except Exception:
                notes.append(name + " did not answer")
    papers = merge_papers([r["items"] for _, r in res])
    oa_count = next((r["count"] for n, r in res if n == "OpenAlex"), 0)
    cr_count = next((r["count"] for n, r in res if n == "Crossref"), 0)
    return {"papers": papers, "notes": notes, "info": [skipped] if skipped else [], "count": max(oa_count, cr_count),
            "sources": [n for n, _ in res], "page": page, "more": any(len(r["items"]) >= 10 for _, r in res)}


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


def _images_commons(q):
    d = get_json("https://commons.wikimedia.org/w/api.php", {
        "action": "query", "generator": "search", "gsrnamespace": 6, "gsrlimit": IMAGE_LIMIT, "gsrsearch": q + " filetype:bitmap",
        "prop": "imageinfo", "iiprop": "url|extmetadata|size|mime", "iiurlwidth": 500, "format": "json"})
    pages = sorted(((d.get("query") or {}).get("pages") or {}).values(), key=lambda p: p.get("index", 0))
    out = []
    for pg in pages:
        ii = (pg.get("imageinfo") or [None])[0]
        if not ii or not re.match(r"^image/(jpeg|png|gif|webp)", ii.get("mime") or ""):
            continue
        m = ii.get("extmetadata") or {}
        val = lambda k: html_to_text((m.get(k) or {}).get("value"))
        lic = val("LicenseShortName") or val("UsageTerms")
        thumb = safe_url(ii.get("thumburl") or ii.get("url"))
        if not thumb:
            continue
        yr = re.search(r"\d{4}", val("DateTimeOriginal") or val("DateTime") or "")
        out.append({"src": "Wikimedia Commons", "title": _s(re.sub(r"\.[a-z]+$", "", (pg.get("title") or "").replace("File:", "", 1), flags=re.I).replace("_", " "), 200),
                    "creator": _s(val("Artist") or val("Credit") or "Unknown", 200), "year": yr.group(0) if yr else "", "license": _s(lic or "Unknown", 120), "lc": lic_class(lic),
                    "thumb": thumb, "full": safe_url(ii.get("url")), "page": safe_url(ii.get("descriptionurl")), "w": int(ii.get("width") or 0), "h": int(ii.get("height") or 0)})
    return out


def _images_nasa(q):
    d = get_json("https://images-api.nasa.gov/search", {"q": q, "media_type": "image", "page_size": 12})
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


def search_images(q):
    res, notes = _run_two(lambda: _images_commons(q), "Wikimedia Commons", lambda: _images_nasa(q), "NASA")
    c = next((r for r in res if r and r[0]["src"] == "Wikimedia Commons"), [])
    n = next((r for r in res if r and r[0]["src"] != "Wikimedia Commons"), [])
    mix = []
    for i in range(max(len(c), len(n))):
        if i < len(c):
            mix.append(c[i])
        if i < len(n):
            mix.append(n[i])
    return {"images": mix, "notes": notes}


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
