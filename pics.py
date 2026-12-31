"""Picture search for StudyDesk, copied from PicFinder (app.py) and fitted into this app.

Sources: Pixabay (needs PIXABAY_API_KEY), Openverse (works without a key; OPENVERSE_CLIENT_ID / OPENVERSE_CLIENT_SECRET
make it faster) and NASA Image and Video Library (no key). Rules kept from PicFinder:
  * keys live only in environment variables, never sent to the browser;
  * answers are cached 24 hours; Pixabay is never asked for more than 90 searches a minute;
  * Pixabay and Openverse pictures are served from THIS server (downloaded once, kept 24 hours), never hot-linked;
  * every picture keeps the creator's name and a link back to the source page; SafeSearch is on."""
import os
import re
import tempfile
import threading
import time
from collections import deque
from urllib.parse import urlparse

import requests
from flask import Blueprint, Response, request

import upstream

bp = Blueprint("pics", __name__)

PB_API = "https://pixabay.com/api/"
OV_API = "https://api.openverse.org/v1/"
OV_PER_PAGE = 20
PER_PAGE = 20
CACHE_TTL = 24 * 3600
MAX_API_PER_MIN = 90
MAX_IMAGE_BYTES = 12 * 1024 * 1024
CACHE_DIR = os.environ.get("CACHE_DIR") or os.path.join(tempfile.gettempdir(), "studydesk_pics")
PB_ID = re.compile(r"^\d{1,12}$")
OV_ID = re.compile(r"^ov_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
SIZES = {"prev": "previewURL", "small": "webformatURL", "large": "largeImageURL"}
TYPES = {"photo", "illustration", "vector"}
ORIS = {"horizontal", "vertical"}
SRCS = {"pixabay", "openverse", "nasa"}
CATEGORIES = {"backgrounds", "fashion", "nature", "science", "education", "feelings", "health", "people", "religion", "places",
              "animals", "industry", "computer", "food", "sports", "transportation", "travel", "buildings", "business", "music"}

_lock = threading.Lock()
_cache = {}                      # key -> (time, payload)
_info = {}                       # picture id -> (time, hit)
_pb_calls, _ov_calls = deque(), deque()
_ov_token = {"value": "", "exp": 0}
_ov_gate = threading.Lock()
_ov_state = {"last": 0.0, "waiting": 0}
_dl_slots = threading.BoundedSemaphore(4)      # at most 4 pictures downloading at once (small free server)


class ApiError(Exception):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.message, self.status = message, status


def _pb_key():
    return os.environ.get("PIXABAY_API_KEY", "").strip()


def _http_get(url, params=None, headers=None, timeout=10, stream=False):
    """One place for every web request, so tests can replace it."""
    return requests.get(url, params=params, headers=headers, timeout=timeout, stream=stream)


def _http(u):
    u = u if isinstance(u, str) else ""
    return u if re.match(r"^https?://", u, re.I) else ""


def _remember(pid, h):
    with _lock:
        _info[pid] = (time.time(), h)
        if len(_info) > 4000:
            for k in sorted(_info, key=lambda x: _info[x][0])[:1000]:
                _info.pop(k, None)


# ---------------- Pixabay ----------------
def pixabay_call(params):
    key = _pb_key()
    if not key:
        raise ApiError("Pixabay is not set up on this site yet.", 503)
    now = time.time()
    with _lock:
        while _pb_calls and now - _pb_calls[0] > 60:
            _pb_calls.popleft()
        if len(_pb_calls) >= MAX_API_PER_MIN:
            raise ApiError("Pixabay is very busy right now. Wait a few seconds and try again.", 429)
        _pb_calls.append(now)
    try:
        r = _http_get(PB_API, dict(params, key=key))
    except requests.Timeout:
        raise ApiError("Pixabay took too long to answer.", 504)
    except requests.RequestException:
        raise ApiError("Could not reach Pixabay.", 502)
    if r.status_code == 429:
        raise ApiError("Pixabay is busy and asked us to slow down.", 429)
    if not r.ok:
        raise ApiError("Pixabay had a problem (error %d)." % r.status_code, 502)
    try:
        return r.json()
    except ValueError:
        raise ApiError("Pixabay sent an answer we could not read.", 502)


def _pb_item(h):
    pid = str(int(h["id"]))
    tags = [t.strip() for t in str(h.get("tags") or "").split(",") if t.strip()]
    return {"src": "Pixabay", "title": (", ".join(tags[:3]) or "Picture")[:150].capitalize(), "creator": str(h.get("user") or "Unknown")[:100],
            "year": "", "license": "Pixabay Content License (free to use; check the rules on Pixabay)", "lc": "PIX",
            "thumb": "/img/%s/small" % pid, "full": "/img/%s/large" % pid, "page": _http(h.get("pageURL")),
            "w": int(h.get("imageWidth") or 0), "h": int(h.get("imageHeight") or 0), "kind": str(h.get("type") or "")}


def search_pixabay(q, a, page):
    params = {"q": q, "page": page, "per_page": PER_PAGE, "safesearch": "true", "order": "popular", "lang": "en"}
    if a.get("type") in TYPES:
        params["image_type"] = a["type"]
    if a.get("ori") in ORIS:
        params["orientation"] = a["ori"]
    if a.get("cat") in CATEGORIES:
        params["category"] = a["cat"]
    data = pixabay_call(params)
    hits = [h for h in (data.get("hits") or []) if h.get("id")]
    for h in hits:
        _remember(str(int(h["id"])), h)
    total = int(data.get("totalHits") or 0)
    return [_pb_item(h) for h in hits], page * PER_PAGE < total


# ---------------- Openverse ----------------
def _ov_headers():
    cid, sec = os.environ.get("OPENVERSE_CLIENT_ID", "").strip(), os.environ.get("OPENVERSE_CLIENT_SECRET", "").strip()
    if not (cid and sec):
        return {}
    now = time.time()
    with _lock:
        if _ov_token["value"] and now < _ov_token["exp"]:
            return {"Authorization": "Bearer " + _ov_token["value"]}
    try:
        r = requests.post(OV_API + "auth_tokens/token/", data={"grant_type": "client_credentials", "client_id": cid, "client_secret": sec}, timeout=10)
        tok = r.json().get("access_token") if r.ok else ""
        if tok:
            with _lock:
                _ov_token["value"], _ov_token["exp"] = tok, now + max(60, int(r.json().get("expires_in", 3600)) - 300)
            return {"Authorization": "Bearer " + tok}
    except (requests.RequestException, ValueError):
        pass
    return {}


def ov_get(path, params=None):
    headers = _ov_headers()
    anonymous = not headers
    now = time.time()
    with _lock:
        while _ov_calls and now - _ov_calls[0] > 60:
            _ov_calls.popleft()
        if len(_ov_calls) >= (55 if anonymous else 120):
            raise ApiError("Openverse is very busy right now. Wait a few seconds and try again.", 429)
        _ov_calls.append(now)
        if anonymous:
            if _ov_state["waiting"] >= 6:
                raise ApiError("Openverse is very busy right now. Wait a few seconds and try again.", 429)
            _ov_state["waiting"] += 1
    if anonymous:                       # about 1 request a second without a key
        try:
            with _ov_gate:
                wait = _ov_state["last"] + 1.1 - time.time()
                if wait > 0:
                    time.sleep(wait)
                _ov_state["last"] = time.time()
        finally:
            with _lock:
                _ov_state["waiting"] -= 1
    try:
        r = _http_get(OV_API + path, params, headers, 12)
    except requests.Timeout:
        raise ApiError("Openverse took too long to answer.", 504)
    except requests.RequestException:
        raise ApiError("Could not reach Openverse.", 502)
    if r.status_code == 429:
        raise ApiError("Openverse is busy and asked us to slow down.", 429)
    if r.status_code == 404:
        raise ApiError("That picture is no longer available.", 404)
    if not r.ok:
        raise ApiError("Openverse had a problem (error %d)." % r.status_code, 502)
    return r


def _ov_license(h):
    lic = str(h.get("license") or "").lower()
    ver = str(h.get("license_version") or "")
    name = {"cc0": "CC0 1.0", "pdm": "Public Domain Mark 1.0"}.get(lic) or (("CC " + lic.upper() + (" " + ver if ver else "")).strip() if lic else "Creative Commons")
    lc = "PD" if lic in ("cc0", "pdm") else "BY" if lic == "by" else "BY-SA" if lic == "by-sa" else "other"
    return name, lc


def _ov_item(h):
    name, lc = _ov_license(h)
    title = re.sub(r"\s+", " ", str(h.get("title") or "")).strip()[:150] or "Picture"
    pid = "ov_" + str(h["id"])
    return {"src": "Openverse", "title": title, "creator": str(h.get("creator") or "Unknown")[:100], "year": "", "license": name, "lc": lc,
            "thumb": "/img/%s/small" % pid, "full": "/img/%s/large" % pid, "page": _http(h.get("foreign_landing_url")),
            "w": int(h.get("width") or 0), "h": int(h.get("height") or 0), "kind": str(h.get("category") or "")}


def search_openverse(q, a, page):
    params = {"q": q, "page": page, "page_size": OV_PER_PAGE, "mature": "false"}
    if a.get("type") == "photo":
        params["category"] = "photograph"
    elif a.get("type") in ("illustration", "vector"):
        params["category"] = "illustration"
    if a.get("ori") == "horizontal":
        params["aspect_ratio"] = "wide"
    elif a.get("ori") == "vertical":
        params["aspect_ratio"] = "tall"
    data = ov_get("images/", params).json()
    hits = [h for h in (data.get("results") or []) if isinstance(h, dict) and h.get("id")]
    for h in hits:
        h["_src"] = "openverse"
        _remember("ov_" + str(h["id"]), h)
    pages = int(data.get("page_count") or 0)
    return [_ov_item(h) for h in hits], bool(hits) and page < min(20, pages or 20)


# ---------------- NASA (kept from before) ----------------
def search_nasa(q, a, page):
    items = upstream._images_nasa(q, page)
    return items, len(items) >= 10


# ---------------- search ----------------
def clean_args(a):
    out = {}
    if a.get("src") in SRCS:
        out["src"] = a["src"]
    if a.get("type") in TYPES:
        out["type"] = a["type"]
    if a.get("ori") in ORIS:
        out["ori"] = a["ori"]
    if a.get("cat") in CATEGORIES:
        out["cat"] = a["cat"]
    return out


def search_images(q, a=None, page=1):
    """Pixabay + Openverse + NASA in parallel (or just the one picked), mixed one by one."""
    from concurrent.futures import ThreadPoolExecutor
    a = clean_args(a or {})
    page = max(1, min(int(page or 1), 20))
    ck = (q.lower(), page) + tuple(sorted(a.items()))
    with _lock:
        hit = _cache.get(ck)
    if hit and time.time() - hit[0] < CACHE_TTL:
        return dict(hit[1], cached=True)
    want = [s for s in ("pixabay", "openverse", "nasa") if a.get("src") in (None, s)]
    jobs, notes, info = [], [], []
    fns = {"pixabay": ("Pixabay", search_pixabay), "openverse": ("Openverse", search_openverse), "nasa": ("NASA", search_nasa)}
    for s in want:
        if s == "pixabay" and not _pb_key():
            info.append("Pixabay pictures are off until the site owner adds the Pixabay key.")
            continue
        if s == "nasa" and (a.get("type") in ("vector", "illustration")):
            continue                                  # NASA has photographs only
        jobs.append(s)
    lists, more = [], False
    with ThreadPoolExecutor(max_workers=3) as ex:
        futs = [(s, ex.submit(fns[s][1], q, a, page)) for s in jobs]
        for s, fut in futs:
            try:
                items, m = fut.result(timeout=40)
                lists.append(items)
                more = more or m
            except ApiError as e:
                notes.append(fns[s][0] + ": " + e.message)
            except Exception:
                notes.append(fns[s][0] + " did not answer")
    mix = []
    for i in range(max([len(x) for x in lists] or [0])):
        for x in lists:
            if i < len(x):
                mix.append(x[i])
    out = {"images": mix, "notes": notes, "info": info, "page": page, "more": more}
    if not notes and mix:
        with _lock:
            _cache[ck] = (time.time(), out)
            if len(_cache) > 500:
                for k in sorted(_cache, key=lambda x: _cache[x][0])[:150]:
                    _cache.pop(k, None)
    return dict(out, cached=False)


# ---------------- pictures served from this server ----------------
def get_info(pid):
    with _lock:
        hit = _info.get(pid)
    if hit and time.time() - hit[0] < CACHE_TTL:
        return hit[1]
    if pid.startswith("ov_"):
        h = ov_get("images/%s/" % pid[3:]).json()
        if not isinstance(h, dict) or not h.get("id"):
            raise ApiError("That picture is no longer available.", 404)
        _remember(pid, h)
        return h
    hits = pixabay_call({"id": pid}).get("hits") or []
    if not hits:
        raise ApiError("That picture is no longer available.", 404)
    _remember(pid, hits[0])
    return hits[0]


def _download(url, params=None, headers=None):
    """(bytes, mime). Used for Pixabay and Openverse pictures only; the hosts are fixed by the callers."""
    for attempt in (0, 1):                       # one quiet retry: busy servers often answer the second time
        try:
            with _dl_slots:
                return _download_once(url, params, headers)
        except ApiError as e:
            if attempt or e.status in (404, 429):
                raise
            time.sleep(0.8)


def _download_once(url, params, headers):
    try:
        r = _http_get(url, params, headers, 20, True)
        if r.status_code == 429:
            raise ApiError("The picture site is busy. Wait a minute and try again.", 429)
        if not r.ok:
            raise ApiError("That picture could not be loaded (error %d)." % r.status_code, 502)
        mime = (r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if not mime.startswith("image/"):
            raise ApiError("That picture could not be loaded.", 502)
        data = b""
        for chunk in r.iter_content(65536):
            data += chunk
            if len(data) > MAX_IMAGE_BYTES:
                raise ApiError("That picture is too large to load here.", 502)
        return data, mime
    except requests.RequestException:
        raise ApiError("Could not download the picture. Try again in a moment.", 502)


def _evict():
    try:
        files = [os.path.join(CACHE_DIR, f) for f in os.listdir(CACHE_DIR)]
        if len(files) > 700:
            files.sort(key=lambda p: os.path.getmtime(p))
            for p in files[:100]:
                os.remove(p)
    except OSError:
        pass


def load_picture(pid, size):
    """(bytes, mimetype, extension): downloaded once, then kept on this server for 24 hours."""
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.join(CACHE_DIR, "%s_%s" % (pid, size))
    meta = path + ".meta"
    try:
        if time.time() - os.path.getmtime(path) < CACHE_TTL and os.path.exists(meta):
            with open(path, "rb") as fh, open(meta, encoding="ascii") as mh:
                mime, ext = mh.read().strip().split("|")
                return fh.read(), mime, ext
    except (OSError, ValueError):
        pass
    if pid.startswith("ov_"):
        try:
            data, mime = _download(OV_API + "images/%s/thumb/" % pid[3:], {"full_size": "true"} if size == "large" else None, _ov_headers())
        except ApiError:
            if size != "large":
                raise
            data, mime = _download(OV_API + "images/%s/thumb/" % pid[3:], None, _ov_headers())
    else:
        h = get_info(pid)
        url = h.get(SIZES[size]) or h.get("webformatURL")
        host = (urlparse(url or "").hostname or "").lower()
        if not url or not (host == "pixabay.com" or host.endswith(".pixabay.com")):
            raise ApiError("That picture could not be loaded.", 502)
        data, mime = _download(url)
    ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}.get(mime, "jpg")
    try:
        tmp = path + ".tmp"
        with open(tmp, "wb") as fh:
            fh.write(data)
        os.replace(tmp, path)
        with open(meta, "w", encoding="ascii") as mh:
            mh.write("%s|%s" % (mime, ext))
        _evict()
    except OSError:
        pass
    return data, mime, ext


def local_picture(url):
    """For project packs: bytes and extension of one of our own /img/ links, or None."""
    m = re.fullmatch(r"/img/([^/]+)/(prev|small|large)", url or "")
    if not m or not (PB_ID.match(m.group(1)) or OV_ID.match(m.group(1))):
        return None
    try:
        data, _, ext = load_picture(m.group(1), m.group(2))
        return data, ext
    except ApiError:
        return None


@bp.get("/img/<pid>/<size>")
def picture(pid, size):
    if size not in SIZES or not (PB_ID.match(pid) or OV_ID.match(pid)):
        return ("Not found", 404)
    try:
        data, mime, _ = load_picture(pid, size)
    except ApiError as e:
        return (e.message, e.status)
    resp = Response(data, mimetype=mime)
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp
