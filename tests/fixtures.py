import json

ABS = "Coral reefs are declining worldwide. We found that bleaching events increased significantly after 2015. The results suggest that warming is the main cause. Further work is needed."


def inv(txt):
    o = {}
    for i, w in enumerate(txt.split(" ")):
        o.setdefault(w, []).append(i)
    return o


def W(wid, title, year, cited, **extra):
    d = {"id": "https://openalex.org/" + wid, "doi": "https://doi.org/10.1/" + wid.lower(), "display_name": title, "publication_year": year, "cited_by_count": cited,
         "authorships": [{"author": {"display_name": "Maria Santos"}}, {"author": {"display_name": "John Lee Jr"}}], "open_access": {"oa_url": "https://example.org/%s.pdf" % wid},
         "primary_location": {"source": {"display_name": "Journal of Reefs"}, "landing_page_url": "https://example.org/" + wid}, "abstract_inverted_index": inv(ABS),
         "referenced_works": ["https://openalex.org/W1011", "https://openalex.org/W1012", "https://openalex.org/W1013"], "related_works": ["https://openalex.org/W1021", "https://openalex.org/W1022"], "type": "article"}
    d.update(extra)
    return d


OA = {"results": [W("W1001", "Coral bleaching trends", 2020, 120), W("W1002", "Reef recovery <i>after</i> storms", 2018, 5, open_access={}, abstract_inverted_index=None)]}
CR = {"message": {"items": [
    {"DOI": "10.1/w1001", "title": ["Coral bleaching trends"], "author": [{"given": "Maria", "family": "Santos"}], "issued": {"date-parts": [[2020]]}, "is-referenced-by-count": 100, "abstract": "<jats:p>Dup abstract.</jats:p>", "container-title": ["Journal of Reefs"]},
    {"DOI": "10.2/cr", "title": ["Crossref only paper"], "author": [{"given": "Ana", "family": "Cruz"}], "issued": {"date-parts": [[2021]]}, "is-referenced-by-count": 9,
     "abstract": "<jats:p>The results demonstrate a significant increase in 40% of cases. <script>alert(1)</script></jats:p>", "container-title": ["Sci Jrnl"]}]}}
COM = {"query": {"pages": {
    "1": {"index": 1, "title": "File:Coral reef.jpg", "imageinfo": [{"mime": "image/jpeg", "width": 500, "height": 375, "thumburl": "https://upload.wikimedia.org/a.jpg", "url": "https://upload.wikimedia.org/a.jpg",
          "descriptionurl": "https://commons.wikimedia.org/wiki/File:Coral_reef.jpg", "extmetadata": {"LicenseShortName": {"value": "CC BY-SA 4.0"}, "Artist": {"value": "<a href=\"x\">Jane <b>Doe</b></a><script>1</script>"}, "DateTimeOriginal": {"value": "2019-05-01"}}}]},
    "2": {"index": 2, "title": "File:Old map.png", "imageinfo": [{"mime": "image/png", "width": 300, "height": 450, "thumburl": "https://upload.wikimedia.org/b.png", "url": "https://upload.wikimedia.org/b.png",
          "descriptionurl": "https://commons.wikimedia.org/wiki/File:Old_map.png", "extmetadata": {"LicenseShortName": {"value": "Public domain"}, "Artist": {"value": "Unknown"}}}]},
    "3": {"index": 3, "title": "File:Doc.pdf", "imageinfo": [{"mime": "application/pdf", "thumburl": "https://upload.wikimedia.org/c.png", "url": "https://upload.wikimedia.org/c.pdf", "extmetadata": {}}]}}}}
NASA = {"collection": {"items": [{"data": [{"title": "Earth from space", "nasa_id": "PIA1", "date_created": "2012-03-01T00:00:00Z", "center": "JPL", "photographer": "NASA/JPL"}],
        "links": [{"render": "image", "href": "https://images-assets.nasa.gov/image/PIA1/PIA1~thumb.jpg"}]}]}}
REFS = [W("W1011", "Reef paper A", 2010, 300), W("W1012", "Reef paper B", 2012, 3), W("W1013", "Reef paper C", 2014, 50), W("W1021", "Related X", 2019, 7), W("W1022", "Related Y", 2017, 0)]
FAIL = set()  # names of sources to make fail: "openalex", "crossref", "commons", "nasa"


def fake_get_json(calls, url, params=None):
    calls.append((url, dict(params or {})))
    if "api.openalex.org/works/W" in url:
        return W(url.rsplit("/", 1)[1], "Single " + url.rsplit("/", 1)[1], 2021, 1)
    if "api.openalex.org" in url:
        if "openalex" in FAIL:
            raise RuntimeError("down")
        if params and str(params.get("filter", "")).startswith("openalex:"):
            ids = params["filter"].split(":", 1)[1].split("|")
            return {"results": [w for w in REFS if w["id"].rsplit("/", 1)[1] in ids]}
        return OA
    if "api.crossref.org" in url:
        valid = {"abstract", "URL", "DOI", "title", "author", "published", "container-title", "is-referenced-by-count", "license", "volume", "issue", "page", "type", "publisher", "editor"}
        if any(x not in valid for x in str((params or {}).get("select", "")).split(",") if x):
            return FakeResp({"status": "failed"}, status=400)      # like the real Crossref
        if "crossref" in FAIL:
            raise RuntimeError("down")
        return CR
    if "commons.wikimedia.org" in url:
        if "commons" in FAIL:
            raise RuntimeError("down")
        return COM
    if "images-api.nasa.gov" in url:
        if "nasa" in FAIL:
            raise RuntimeError("down")
        return NASA
    raise AssertionError("unexpected url " + url)


PNG = bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a8f10000000049454e44ae426082")


def fake_fetch_image(url):
    import pack
    if not pack.host_allowed(url):
        return None
    return PNG, "png"


# ---- Sturch search + PicFinder pictures (plain `requests` calls) ----
import types  # noqa: E402

ARXIV_XML = """<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/2101.00001</id>
<title>Coral bleaching detected from satellites</title><summary>Coral reefs are declining worldwide. We found that bleaching events increased significantly after 2015. The results suggest that warming is the main cause. Further work is needed.</summary>
<published>2021-01-02T00:00:00Z</published><author><name>Ana Cruz</name></author><link href="http://arxiv.org/abs/2101.00001" rel="alternate" type="text/html"/></entry></feed>"""
PIXABAY = {"totalHits": 40, "hits": [
    {"id": 111, "tags": "coral, reef, sea", "user": "Pixa Fan", "pageURL": "https://pixabay.com/photos/coral-111/", "webformatURL": "https://pixabay.com/get/a_640.jpg",
     "largeImageURL": "https://pixabay.com/get/a_1280.jpg", "previewURL": "https://cdn.pixabay.com/a_150.jpg", "imageWidth": 4000, "imageHeight": 3000, "type": "photo"},
    {"id": 222, "tags": "diagram, plant", "user": "Drawer", "pageURL": "https://pixabay.com/vectors/plant-222/", "webformatURL": "https://pixabay.com/get/b_640.png",
     "largeImageURL": "https://pixabay.com/get/b_1280.png", "previewURL": "https://cdn.pixabay.com/b_150.png", "imageWidth": 1000, "imageHeight": 2000, "type": "vector"}]}
OPENVERSE = {"page_count": 3, "result_count": 50, "results": [
    {"id": "11111111-2222-3333-4444-555555555555", "title": "Reef map", "creator": "Jo Map", "foreign_landing_url": "https://example.org/reef", "license": "by-sa",
     "license_version": "4.0", "width": 800, "height": 600, "category": "illustration"},
    {"id": "aaaaaaaa-2222-3333-4444-555555555555", "title": "Old chart", "creator": "", "foreign_landing_url": "https://example.org/chart", "license": "cc0", "width": 500, "height": 500}]}
SENT = []


class FakeResp:
    def __init__(self, data=None, text="", status=200, content=b"", ctype="application/json"):
        self._d, self.text, self.status_code, self.ok = data, text, status, status < 400
        self._c, self.headers = content, {"Content-Type": ctype}

    def json(self):
        return self._d

    def iter_content(self, n):
        yield self._c


def fake_http_get(url, params=None, headers=None, timeout=10, stream=False):
    SENT.append((url, dict(params or {})))
    if "pixabay.com/api" in url:
        if "pixabay" in FAIL:
            raise RuntimeError("down")
        return FakeResp(PIXABAY)
    if "api.openverse.org" in url and "/thumb/" in url:
        return FakeResp(content=PNG, ctype="image/png")
    if "api.openverse.org" in url:
        if "openverse" in FAIL:
            raise RuntimeError("down")
        return FakeResp(OPENVERSE)
    if "pixabay.com/get" in url:
        return FakeResp(content=PNG, ctype="image/png")
    if "api.openalex.org" in url:
        if "openalex" in FAIL:
            raise RuntimeError("down")
        res = [dict(w, title=w["display_name"], biblio={}) for w in OA["results"]]
        return FakeResp({"results": res, "meta": {"count": 321}})
    if "api.crossref.org" in url:
        valid = {"abstract", "URL", "DOI", "title", "author", "published", "container-title", "is-referenced-by-count", "license", "volume", "issue", "page", "type", "publisher", "editor"}
        if any(x not in valid for x in str((params or {}).get("select", "")).split(",") if x):
            return FakeResp({"status": "failed"}, status=400)      # like the real Crossref
        if "crossref" in FAIL:
            raise RuntimeError("down")
        return FakeResp(CR)
    if "arxiv.org" in url:
        if "arxiv" in FAIL:
            raise RuntimeError("down")
        return FakeResp(text=ARXIV_XML)
    raise AssertionError("unexpected url " + url)


def fake_requests():
    """A stand-in for the `requests` module inside sturch.core."""
    return types.SimpleNamespace(get=lambda url, params=None, timeout=10, headers=None: fake_http_get(url, params, headers, timeout))
