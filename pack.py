"""Builds the study pack (.zip): reading summaries, images with credits, notes, flashcards,
an A-Z works cited list and a BibTeX file. Opens offline."""
import io
import re
import zipfile
from datetime import datetime, timezone
from urllib.parse import urlparse

import requests
from flask import render_template

import cite as C
import pics
import highlight as H

MAX_IMAGES = 30
MAX_IMAGE_BYTES = 3_000_000
MAX_TOTAL_BYTES = 40_000_000
ALLOWED_HOSTS = ("upload.wikimedia.org", "images-assets.nasa.gov")
EXT = {"image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp"}


def host_allowed(url):
    """Only https links on the image hosts we search. The pinned data comes from the browser,
    so the server must not fetch just any address (that would be an SSRF hole)."""
    try:
        u = urlparse(url)
    except Exception:
        return False
    return u.scheme == "https" and (u.hostname or "") in ALLOWED_HOSTS and u.port in (None, 443) and not u.username


def fetch_image(url):
    """Download one image. Returns (bytes, extension) or None. Redirects are refused."""
    if not host_allowed(url):
        return None
    try:
        r = requests.get(url, timeout=10, stream=True, allow_redirects=False, headers={"User-Agent": "StudyDesk/1.0 (student project)"})
        try:
            ctype = (r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if r.status_code != 200 or ctype not in EXT:
                return None
            data = r.raw.read(MAX_IMAGE_BYTES + 1, decode_content=True)
            if len(data) > MAX_IMAGE_BYTES or not data:
                return None
            return data, EXT[ctype]
        finally:
            r.close()
    except Exception:
        return None


def build(project, fetch=None):
    fetch = fetch or fetch_image  # looked up now, so it can be replaced in tests
    papers = sorted(project["papers"], key=C.sort_key)
    summaries = []
    for p in papers:
        ss = H.sentences(p.get("abstract") or "")
        keys = H.pick_keys(ss, 3)
        summaries.append({"p": p, "authors": ", ".join((a.get("given", "") + " " + a["family"]).strip() for a in p.get("authors", [])[:8]),
                          "sents": [(s, i in keys) for i, s in enumerate(ss)]})
    images, total, skipped = [], 0, 0
    for n, im in enumerate(project["images"][:MAX_IMAGES], 1):
        thumb = im.get("thumb") or ""
        got = pics.local_picture(thumb) if thumb.startswith("/img/") else fetch(thumb)
        if got and total + len(got[0]) <= MAX_TOTAL_BYTES:
            total += len(got[0])
            fn = "images/%02d.%s" % (n, got[1])
            images.append({"file": fn, "data": got[0], "credit": C.attribution(im), "title": im.get("title")})
        else:
            skipped += 1
            images.append({"file": None, "data": None, "credit": C.attribution(im), "title": im.get("title")})
    cited = [C.cite(p, "apa") for p in papers]
    bib = "\n\n".join(C.cite(p, "bib") for p in papers)
    made = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    html = render_template("pack.html", project=project, summaries=summaries, images=images, cited=cited, cards=project["cards"], made=made, skipped=skipped)
    credits = "\n".join(i["credit"] for i in images)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("index.html", html)
        z.writestr("works_cited.txt", "\n\n".join(cited) + "\n")
        z.writestr("references.bib", bib + "\n")
        z.writestr("image_credits.txt", credits + "\n")
        z.writestr("notes.txt", project.get("notes") or "")
        z.writestr("README.txt", "Open index.html. It works without internet.\nCitations are built automatically from each paper's data. Check them against your style guide.\nCheck each image's license on its source page before you publish it.\n")
        for i in images:
            if i["data"]:
                z.writestr(i["file"], i["data"])
    return buf.getvalue()


def zip_name(name):
    return (re.sub(r"[^A-Za-z0-9]+", "-", name or "").strip("-") or "study") + "-pack.zip"
