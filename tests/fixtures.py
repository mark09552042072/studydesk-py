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
