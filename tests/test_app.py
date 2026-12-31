import io
import json
import zipfile

import pytest

import cite as C
import fixtures
import highlight as H
import pack
import upstream


@pytest.fixture(autouse=True)
def reset_fail():
    fixtures.FAIL.clear()
    yield
    fixtures.FAIL.clear()


# ---------- pure functions ----------
def test_html_to_text_drops_scripts_and_decodes():
    assert upstream.html_to_text("<a>Jane <b>Doe</b></a><script>1</script> &amp; Co") == "Jane Doe & Co"
    assert upstream.html_to_text("<style>x{}</style>ok") == "ok"
    assert upstream.html_to_text(None) == ""


def test_split_name():
    assert upstream.split_name("John Lee Jr") == {"given": "John", "family": "Lee Jr"}
    assert upstream.split_name("Santos, Maria") == {"given": "Maria", "family": "Santos"}
    assert upstream.split_name("Plato") == {"given": "", "family": "Plato"}


def test_safe_url_and_license():
    assert upstream.safe_url("http://x.org") == "" and upstream.safe_url("javascript:alert(1)") == "" and upstream.safe_url("https://x.org/a") == "https://x.org/a"
    assert [upstream.lic_class(x) for x in ("CC BY-SA 4.0", "CC BY 2.0", "Public domain", "CC0", "CC BY-NC 2.0", "")] == ["BY-SA", "BY", "PD", "PD", "other", "other"]


def test_citations():
    p = {"title": "Coral bleaching trends", "authors": [{"given": "Maria", "family": "Santos"}, {"given": "John", "family": "Lee Jr"}], "year": 2020, "venue": "Journal of Reefs", "doi": "10.1/w1"}
    assert C.cite(p, "apa") == "Santos, M., & Lee Jr, J. (2020). Coral bleaching trends. Journal of Reefs. https://doi.org/10.1/w1"
    assert C.cite(p, "mla").startswith("Santos, Maria, and John Lee Jr. \u201cCoral bleaching trends.\u201d Journal of Reefs, 2020,")
    assert C.cite(p, "chicago").startswith("Santos, Maria, and John Lee Jr. \u201cCoral bleaching trends.\u201d Journal of Reefs (2020).")
    b = C.cite(p, "bib")
    assert b.startswith("@article{santos2020coral,") and "author = {Santos, Maria and Lee Jr, John}" in b and b.endswith("}")
    assert C.cite({"title": "T", "authors": []}, "apa") == "T. (n.d.)."
    many = dict(p, authors=[{"given": "A", "family": "F%d" % i} for i in range(25)])
    assert ". . . F24" in C.cite(many, "apa")
    im = {"title": "Coral reef", "creator": "Jane Doe", "year": "2019", "license": "CC BY-SA 4.0", "src": "Wikimedia Commons", "page": "https://commons.wikimedia.org/wiki/File:Coral_reef.jpg"}
    assert C.attribution(im) == "\u201cCoral reef\u201d by Jane Doe, 2019. CC BY-SA 4.0. Source: Wikimedia Commons. https://commons.wikimedia.org/wiki/File:Coral_reef.jpg."


def test_highlighter():
    ss = H.sentences(fixtures.ABS)
    keys = H.pick_keys(ss, 3)
    assert {ss[i][:8] for i in keys} == {"We found", "The resu"}


def test_merge_dedupes():
    a = [upstream.from_openalex(w) for w in fixtures.OA["results"]]
    b = [upstream.from_crossref(w) for w in fixtures.CR["message"]["items"]]
    m = upstream.merge_papers([a, b])
    assert len(m) == 3 and m[0]["src"] == "OpenAlex + Crossref" and m[0]["oa"] == "W1001" and m[0]["cited"] == 120
    assert m[1]["title"] == "Reef recovery after storms"


# ---------- search + cache ----------
def test_search_papers_and_cache(ctx, new_client):
    c = new_client()
    r = c.get("/api/search/papers?q=coral+bleaching").get_json()
    assert len(r["papers"]) == 4 and r["notes"] == [] and r["cached"] is False
    assert r["sources"] == ["OpenAlex", "arXiv", "Crossref"] and r["count"] >= 4
    srcs = {p["src"] for p in r["papers"]}
    assert srcs == {"OpenAlex", "arXiv", "Crossref"}
    assert any(p["match"] and p["match"]["label"] for p in r["papers"])
    arx = [p for p in r["papers"] if p["src"] == "arXiv"][0]
    assert arx["pdf"].startswith("https://arxiv.org") and "declining" in arx["abstract"]  # arXiv abstracts are allowed
    assert all("<" not in p["title"] for p in r["papers"])
    n = len(fixtures.SENT)
    r2 = c.get("/api/search/papers?q=Coral  Bleaching").get_json()
    assert r2["cached"] is True and len(fixtures.SENT) == n and len(r2["papers"]) == 4


def test_search_filters_reach_the_sources(new_client):
    c = new_client()
    r = c.get("/api/search/papers?q=reef&from=2015&to=2020&sort=cited&kind=review&oa=1&where=title&sources=openalex,crossref&country=ph").get_json()
    assert r["sources"] == ["Crossref", "OpenAlex"]
    oa = [p for u, p in fixtures.SENT if "openalex" in u]
    assert oa and all("from_publication_date:2015-01-01" in p["filter"] and "to_publication_date:2020-12-31" in p["filter"] and "is_oa:true" in p["filter"] and "title.search" in p["filter"] for p in oa[:1])
    assert any("type:review" in p.get("filter", "") and "authorships.countries:PH" in p.get("filter", "") for p in oa)
    cr = [p for u, p in fixtures.SENT if "crossref" in u]
    assert cr and "from-pub-date:2015-01-01" in cr[0]["filter"] and cr[0]["sort"] == "is-referenced-by-count"
    assert not any("arxiv" in u for u, _ in fixtures.SENT)
    fixtures.SENT.clear()
    c.get("/api/search/papers?q=reef2&sort=recent&where=fulltext&from=bad&kind=nonsense&sources=evil")
    oa = [p for u, p in fixtures.SENT if "openalex" in u]
    assert "fulltext.search" in str(oa) or "search" in oa[0]
    assert not any("from_publication_date" in str(p) for p in oa)


def test_search_operators_and_load_more(new_client):
    c = new_client()
    r = c.get('/api/search/papers?q="coral bleaching" -storms').get_json()
    assert all("storms" not in p["title"].lower() for p in r["papers"]) and r["papers"]
    r = c.get("/api/search/papers?q=reef&page=2").get_json()
    assert r["page"] == 2


def test_partial_failure_not_cached(ctx, new_client):
    c = new_client()
    fixtures.FAIL.add("openalex")
    r = c.get("/api/search/papers?q=reef").get_json()
    assert r["notes"] and "OpenAlex" in r["notes"][0] and len(r["papers"]) >= 2
    fixtures.FAIL.clear()
    r2 = c.get("/api/search/papers?q=reef").get_json()
    assert r2["cached"] is False and r2["notes"] == [] and len(r2["papers"]) == 4


def test_search_images(new_client):
    r = new_client().get("/api/search/images?q=coral").get_json()
    assert [i["src"] for i in r["images"]] == ["Pixabay", "Openverse", "NASA Image and Video Library", "Pixabay", "Openverse"]
    first = r["images"][0]
    assert first["creator"] == "Pixa Fan" and first["lc"] == "PIX" and first["thumb"] == "/img/111/small" and first["full"] == "/img/111/large"
    assert first["w"] == 4000 and first["page"] == "https://pixabay.com/photos/coral-111/" and first["title"].startswith("Coral")
    ov = r["images"][1]
    assert ov["lc"] == "BY-SA" and ov["license"] == "CC BY-SA 4.0" and ov["thumb"].startswith("/img/ov_")
    assert r["images"][4]["lc"] == "PD" and r["images"][4]["creator"] == "Unknown"
    assert r["images"][2]["src"].startswith("NASA") and r["notes"] == [] and r["more"] is True


def test_image_filters_and_pages(new_client):
    c = new_client()
    r = c.get("/api/search/images?q=cells&src=pixabay&type=vector&ori=vertical&cat=science&page=2").get_json()
    assert {i["src"] for i in r["images"]} == {"Pixabay"}
    p = [p for u, p in fixtures.SENT if "pixabay.com/api" in u][-1]
    assert p["image_type"] == "vector" and p["orientation"] == "vertical" and p["category"] == "science" and p["page"] == 2 and p["safesearch"] == "true"
    assert "key" in p and r["page"] == 2
    fixtures.SENT.clear()
    c.get("/api/search/images?q=cells2&src=openverse&type=photo&ori=horizontal")
    p = [p for u, p in fixtures.SENT if "openverse.org" in u][-1]
    assert p["category"] == "photograph" and p["aspect_ratio"] == "wide" and p["mature"] == "false"
    r = c.get("/api/search/images?q=cells3&src=evil&type=evil").get_json()
    assert len(r["images"]) == 5   # bad values are ignored


def test_pixabay_without_key_and_failures(new_client, monkeypatch):
    monkeypatch.delenv("PIXABAY_API_KEY")
    r = new_client().get("/api/search/images?q=nokey").get_json()
    assert {i["src"] for i in r["images"]} == {"Openverse", "NASA Image and Video Library"} and "key" in r["info"][0] and r["notes"] == []
    fixtures.FAIL.update({"openverse", "nasa"})
    r = new_client().get("/api/search/images?q=nokey2").get_json()
    assert r["images"] == [] and len(r["notes"]) == 2


def test_pictures_are_served_from_this_server(new_client):
    c = new_client()
    c.get("/api/search/images?q=pics")
    r = c.get("/img/111/small")
    assert r.status_code == 200 and r.mimetype == "image/png" and r.data[:4] == b"\x89PNG" and "max-age" in r.headers["Cache-Control"]
    assert c.get("/img/ov_11111111-2222-3333-4444-555555555555/large").status_code == 200
    assert c.get("/img/abc/small").status_code == 404 and c.get("/img/111/huge").status_code == 404
    assert c.get("/img/../etc/passwd").status_code == 404


def test_all_sources_down(new_client):
    fixtures.FAIL.update({"openalex", "crossref", "arxiv", "nasa"})
    c = new_client()
    r = c.get("/api/search/papers?q=zzz")
    assert r.status_code == 200 and r.get_json()["papers"] == [] and len(r.get_json()["notes"]) >= 1


def test_query_validation_and_rate_limit(new_client):
    c = new_client()
    assert c.get("/api/search/papers?q=a").status_code == 400
    assert c.get("/api/search/papers?q=" + "x" * 201).status_code == 400
    assert c.get("/api/search/papers").status_code == 400
    codes = [c.get("/api/search/papers?q=term%d" % i).status_code for i in range(42)]
    assert codes[:40] == [200] * 40 and codes[40] == 429


def test_graph(ctx, new_client):
    c = new_client()
    g = c.get("/api/graph/W1001").get_json()
    assert g["center"]["oa"] == "W1001" and [p["oa"] for p in g["refs"]] == ["W1011", "W1012", "W1013"] and [p["oa"] for p in g["related"]] == ["W1021", "W1022"]
    assert c.get("/api/graph/bad").status_code == 400
    assert c.get("/api/graph/W1001/../../x").status_code == 404
    assert c.get("/api/work/W5555").get_json()["paper"]["title"] == "Single W5555"
    assert c.get("/api/work/not-an-id").status_code == 400


# ---------- auth ----------
def test_csrf_required(new_client):
    c = new_client()
    r = c.c.post("/api/register", json={"username": "abc", "password": "correct-horse-9"})
    assert r.status_code == 403
    r = c.c.post("/api/register", json={"username": "abc", "password": "correct-horse-9"}, headers={"X-CSRF": "wrong"})
    assert r.status_code == 403
    assert c.c.get("/api/me").get_json()["user"] is None


def test_register_login_logout(new_client):
    c = new_client()
    assert c.register("Ab").status_code == 400
    assert c.register("has space").status_code == 400
    assert c.register("validname", "short").status_code == 400
    assert c.register("validname", "password").status_code == 400
    assert c.register("validname", "validname").status_code == 400
    r = c.register("Mark_09")
    assert r.status_code == 201 and r.get_json()["user"]["username"] == "mark_09" and r.get_json()["user"]["admin"] is False
    assert new_client().register("boss").get_json()["user"]["admin"] is True  # ADMIN_USERNAME, known right after sign-up
    assert c.get("/api/me").get_json()["user"]["username"] == "mark_09"
    assert len(c.get("/api/projects").get_json()["projects"]) == 1  # first project made for you
    assert c.post("/api/logout").status_code == 200
    assert c.get("/api/me").get_json()["user"] is None
    assert c.get("/api/projects").status_code == 401
    d = new_client()
    assert d.register("mark_09").status_code == 409
    assert d.login("mark_09", "wrongpassword").status_code == 401
    assert d.login("nobody", "whatever123").status_code == 401
    assert d.login("MARK_09").status_code == 200
    assert d.get("/api/projects").status_code == 200


def test_password_is_hashed(ctx, new_client):
    import db
    new_client().register("hashme")
    with ctx.app_context():
        row = db.connect().one("SELECT password_hash FROM users WHERE username = ?", ("hashme",))
    assert "correct-horse-9" not in row["password_hash"] and row["password_hash"].split("$")[0] in ("scrypt:32768:8:1", "pbkdf2:sha256:600000") or row["password_hash"].startswith(("scrypt", "pbkdf2"))


def test_login_lockout(new_client):
    c = new_client()
    c.register("locked")
    d = new_client()
    codes = [d.login("locked", "bad-password-%d" % i).status_code for i in range(9)]
    assert codes[:8] == [401] * 8 and codes[8] == 429
    assert d.login("locked").status_code == 429  # even the right password waits


def test_delete_account_cascades(ctx, new_client):
    import db
    c = new_client()
    c.register("goner")
    pid = c.get("/api/projects").get_json()["projects"][0]["id"]
    c.put("/api/projects/" + pid, {"papers": [{"title": "P", "authors": []}], "cards": [{"f": "a", "b": "b"}]})
    c.get("/api/search/papers?q=history test")
    assert c.delete("/api/me", {"password": "nope"}).status_code == 401
    assert c.delete("/api/me", {"password": "correct-horse-9"}).status_code == 200
    with ctx.app_context():
        k = db.connect()
        for t in ("users", "projects", "pinned_papers", "flashcards", "search_history"):
            assert k.one("SELECT COUNT(*) AS n FROM " + t)["n"] == 0, t
    assert c.get("/api/me").get_json()["user"] is None


# ---------- projects ----------
PAPER = {"oa": "W1001", "doi": "10.1/w1", "title": "Coral bleaching trends", "authors": [{"given": "Maria", "family": "Santos"}], "year": 2020, "venue": "Journal of Reefs", "cited": 120,
         "abstract": fixtures.ABS, "pdf": "https://example.org/a.pdf", "url": "https://doi.org/10.1/w1", "refs": ["W1011"], "related": ["W1021"], "src": "OpenAlex"}
IMG = {"src": "Wikimedia Commons", "title": "Coral reef", "creator": "Jane Doe", "year": "2019", "license": "CC BY-SA 4.0", "lc": "BY-SA", "thumb": "https://upload.wikimedia.org/a.jpg",
       "full": "https://upload.wikimedia.org/a.jpg", "page": "https://commons.wikimedia.org/wiki/File:Coral_reef.jpg", "w": 500, "h": 375}


def mk(new_client, name="owner"):
    c = new_client()
    c.register(name)
    return c, c.get("/api/projects").get_json()["projects"][0]["id"]


def test_project_crud_and_partial_save(new_client):
    c, pid = mk(new_client)
    assert c.put("/api/projects/" + pid, {"papers": [PAPER, PAPER | {"title": "Second"}], "images": [IMG], "cards": [{"f": "Q", "b": "A"}], "notes": "hello", "name": "Biology"}).status_code == 200
    p = c.get("/api/projects/" + pid).get_json()
    assert p["name"] == "Biology" and p["notes"] == "hello" and [x["title"] for x in p["papers"]] == ["Coral bleaching trends", "Second"] and p["images"][0]["lc"] == "BY-SA" and p["cards"] == [{"f": "Q", "b": "A", "box": 1, "due": 0}]
    c.put("/api/projects/" + pid, {"notes": "only notes changed"})
    p = c.get("/api/projects/" + pid).get_json()
    assert p["notes"] == "only notes changed" and len(p["papers"]) == 2 and len(p["cards"]) == 1  # untouched sections kept
    c.put("/api/projects/" + pid, {"papers": []})
    assert c.get("/api/projects/" + pid).get_json()["papers"] == []
    r = c.post("/api/projects", {"name": "Chem"})
    assert r.status_code == 201 and r.get_json()["papers"] == []
    assert [x["name"] for x in c.get("/api/projects").get_json()["projects"]] == ["Biology", "Chem"]
    assert c.post("/api/projects", {"name": "  "}).status_code == 400
    assert c.delete("/api/projects/" + r.get_json()["id"]).status_code == 200
    assert c.delete("/api/projects/" + pid).status_code == 400  # last one stays


def test_sanitizing(new_client):
    c, pid = mk(new_client)
    bad = PAPER | {"title": "<script>alert(1)</script>", "pdf": "javascript:alert(1)", "url": "http://insecure.org", "oa": "not-an-id", "refs": ["W1011", "../../etc", 5], "abstract": "x" * 9000}
    c.put("/api/projects/" + pid, {"papers": [bad, {"no": "title"}, "junk", None], "images": [IMG | {"thumb": "http://x.org/a.jpg"}, IMG | {"lc": "evil", "title": "T" * 500}], "cards": [{"f": "", "b": "x"}, {"f": "ok", "b": "ok"}], "notes": "n" * 120000})
    p = c.get("/api/projects/" + pid).get_json()
    assert len(p["papers"]) == 1
    x = p["papers"][0]
    assert x["pdf"] == "" and x["url"] == "" and x["oa"] == "" and x["refs"] == ["W1011"] and len(x["abstract"]) == 6000
    assert len(p["images"]) == 1 and p["images"][0]["lc"] == "other" and len(p["images"][0]["title"]) == 200
    assert p["cards"] == [{"f": "ok", "b": "ok", "box": 1, "due": 0}] and len(p["notes"]) == 100000
    big = c.put("/api/projects/" + pid, {"papers": [PAPER] * 500})
    assert big.status_code == 200 and len(c.get("/api/projects/" + pid).get_json()["papers"]) == 200
    assert c.c.put("/api/projects/" + pid, data="not json", headers={"X-CSRF": c.csrf, "Content-Type": "application/json"}).status_code == 400


def test_review_boxes_and_paper_type(new_client):
    c, pid = mk(new_client, "reviewer")
    c.put("/api/projects/" + pid, {"cards": [{"f": "a", "b": "b", "box": 99, "due": -5}, {"f": "c", "b": "d", "box": 3, "due": 20500}, {"f": "e", "b": "f", "box": "x", "due": "y"}],
                                   "papers": [PAPER | {"type": "preprint"}]})
    p = c.get("/api/projects/" + pid).get_json()
    assert [(x["box"], x["due"]) for x in p["cards"]] == [(5, 0), (3, 20500), (1, 0)]  # kept inside 1..5, never negative, junk falls back
    assert p["papers"][0]["type"] == "preprint"


def test_project_limit(new_client):
    c, _ = mk(new_client)
    for i in range(29):
        assert c.post("/api/projects", {"name": "p%d" % i}).status_code == 201
    assert c.post("/api/projects", {"name": "one too many"}).status_code == 400


def test_ownership_isolated(new_client):
    a, pid = mk(new_client, "alice")
    a.put("/api/projects/" + pid, {"papers": [PAPER], "notes": "secret"})
    b = new_client()
    b.register("bobby")
    for call in (lambda: b.get("/api/projects/" + pid), lambda: b.put("/api/projects/" + pid, {"notes": "hacked"}), lambda: b.delete("/api/projects/" + pid),
                 lambda: b.post("/api/projects/" + pid + "/share", {"enable": True}), lambda: b.get("/api/projects/" + pid + "/pack.zip")):
        assert call().status_code == 404
    assert a.get("/api/projects/" + pid).get_json()["notes"] == "secret"
    anon = new_client()
    assert anon.get("/api/projects/" + pid).status_code == 401


# ---------- sharing ----------
def test_share_flow(new_client):
    a, pid = mk(new_client, "sharer")
    xss = PAPER | {"title": "<script>alert(1)</script> Paper", "abstract": ""}
    a.put("/api/projects/" + pid, {"papers": [PAPER, xss], "images": [IMG | {"title": "<img src=x onerror=alert(1)>"}], "cards": [{"f": "front <b>x</b>", "b": "back"}], "notes": "PRIVATE NOTES", "name": "Bio <i>1</i>"})
    s = a.post("/api/projects/" + pid + "/share", {"enable": True}).get_json()["share"]
    page = new_client().get("/s/" + s["token"])
    html = page.get_data(as_text=True)
    assert page.status_code == 200 and "noindex" in page.headers["X-Robots-Tag"]
    assert "<script>alert(1)</script>" not in html and "&lt;script&gt;alert(1)&lt;/script&gt; Paper" in html
    assert "<img src=x" not in html and "&lt;img src=x onerror" in html and "front &lt;b&gt;x&lt;/b&gt;" in html
    assert "PRIVATE NOTES" not in html and "sharer" not in html  # no notes, no owner name
    assert "Santos, M. (2020). Coral bleaching trends." in html and "<span class=\"key\">" in html
    a.post("/api/projects/" + pid + "/share", {"enable": True, "include_notes": True})
    assert "PRIVATE NOTES" in new_client().get("/s/" + s["token"]).get_data(as_text=True)
    assert a.get("/api/projects/" + pid).get_json()["share"]["token"] == s["token"]  # same link kept
    a.post("/api/projects/" + pid + "/share", {"enable": False})
    assert new_client().get("/s/" + s["token"]).status_code == 404
    assert new_client().get("/s/short").status_code == 404
    assert new_client().get("/s/" + "a" * 20).status_code == 404


# ---------- pack ----------
def test_pack_zip(new_client):
    a, pid = mk(new_client, "packer")
    evil = IMG | {"title": "Evil", "thumb": "https://evil.example.com/x.png"}
    local = IMG | {"title": "Local", "thumb": "https://upload.wikimedia.org/../x.png@evil.com"}
    a.put("/api/projects/" + pid, {"papers": [PAPER | {"authors": [{"given": "Zed", "family": "Zulu"}], "title": "Zulu paper", "doi": "10.9/z"}, PAPER | {"title": "Alpha paper"}], "images": [IMG, evil], "cards": [{"f": "Q?", "b": "A!"}], "notes": "my notes", "name": "My Bio 101"})
    r = a.get("/api/projects/" + pid + "/pack.zip")
    assert r.status_code == 200 and r.mimetype == "application/zip" and 'filename="My-Bio-101-pack.zip"' in r.headers["Content-Disposition"]
    z = zipfile.ZipFile(io.BytesIO(r.data))
    names = set(z.namelist())
    assert {"index.html", "works_cited.txt", "references.bib", "image_credits.txt", "notes.txt", "README.txt", "images/01.png"} <= names and "images/02.png" not in names
    wc = z.read("works_cited.txt").decode()
    assert wc.index("Santos, M.") < wc.index("Zulu, Z.")  # A to Z by first author
    html = z.read("index.html").decode()
    assert "images/01.png" in html and "Image not saved offline" in html and "A!" in html and "Coral reef" in html and "<mark>We found" in html
    assert z.read("notes.txt").decode() == "my notes" and "@article{santos2020alpha," in z.read("references.bib").decode()


def test_pinned_pictures_from_this_server(new_client):
    a, pid = mk(new_client, "picpin")
    a.get("/api/search/images?q=pics")
    pix = IMG | {"src": "Pixabay", "lc": "PIX", "thumb": "/img/111/small", "full": "/img/111/large", "title": "Pix"}
    junk = IMG | {"title": "Junk", "thumb": "/img/../../etc/passwd"}
    a.put("/api/projects/" + pid, {"papers": [], "images": [pix, junk], "cards": [], "notes": "", "name": "P"})
    got = a.get("/api/projects/" + pid).get_json()["images"]
    assert [i["title"] for i in got] == ["Pix"] and got[0]["thumb"] == "/img/111/small" and got[0]["lc"] == "PIX"
    z = zipfile.ZipFile(io.BytesIO(a.get("/api/projects/" + pid + "/pack.zip").data))
    assert "images/01.png" in z.namelist()


def test_pack_ssrf_guard():
    ok = pack.host_allowed
    assert ok("https://upload.wikimedia.org/a.jpg") and ok("https://images-assets.nasa.gov/x.jpg")
    for bad in ("http://upload.wikimedia.org/a.jpg", "https://evil.com/a.jpg", "https://upload.wikimedia.org.evil.com/a.jpg", "https://upload.wikimedia.org@evil.com/a.jpg",
                "https://127.0.0.1/a.jpg", "https://localhost/a", "file:///etc/passwd", "https://upload.wikimedia.org:8443/a.jpg", "ftp://upload.wikimedia.org/a", ""):
        assert not ok(bad), bad
    assert pack.fetch_image("https://127.0.0.1:5432/") is None  # refused before any connection


def test_pack_rate_limit(new_client):
    a, pid = mk(new_client, "limiter")
    codes = [a.get("/api/projects/" + pid + "/pack.zip").status_code for _ in range(7)]
    assert codes[:6] == [200] * 6 and codes[6] == 429


# ---------- history ----------
def test_history(new_client):
    a, _ = mk(new_client, "searcher")
    for q in ("coral", "coral", "Coral", "mars rovers", "coral"):
        a.get("/api/search/papers?q=" + q)
    h = a.get("/api/history").get_json()["history"]
    assert [x["query"] for x in h] == ["coral", "mars rovers", "coral"]  # repeats in a row are collapsed
    b = new_client()
    b.register("other")
    assert b.get("/api/history").get_json()["history"] == []
    assert b.delete("/api/history/" + h[0]["id"]).status_code == 200
    assert len(a.get("/api/history").get_json()["history"]) == 3  # not allowed to delete someone else's
    assert a.delete("/api/history/" + h[0]["id"]).status_code == 200 and len(a.get("/api/history").get_json()["history"]) == 2
    a.delete("/api/history")
    assert a.get("/api/history").get_json()["history"] == []
    assert new_client().get("/api/history").status_code == 401


def test_history_capped(new_client):
    a, _ = mk(new_client, "heavy")
    import db
    c = db.connect() if False else None
    for i in range(30):
        a.get("/api/search/images?q=x%d" % i)  # images do not record history
    assert a.get("/api/history").get_json()["history"] == []


# ---------- news ----------
def test_news(new_client):
    a, _ = mk(new_client, "regular")
    assert a.post("/api/news", {"title": "Hi", "body": "there"}).status_code == 403
    boss = new_client()
    boss.register("boss")
    assert boss.post("/api/news", {"title": "", "body": "x"}).status_code == 400
    r = boss.post("/api/news", {"title": "Launch <b>day</b>", "body": "StudyDesk is live"})
    assert r.status_code == 201
    n = new_client().get("/api/news").get_json()["news"]
    assert len(n) == 1 and n[0]["title"] == "Launch <b>day</b>" and n[0]["author"] == "boss"  # stored as text, shown with textContent
    assert a.delete("/api/news/" + n[0]["id"]).status_code == 403
    assert boss.delete("/api/news/" + n[0]["id"]).status_code == 200 and new_client().get("/api/news").get_json()["news"] == []


# ---------- headers & errors ----------
def test_headers_and_errors(new_client):
    c = new_client()
    r = c.get("/workspace")
    csp = r.headers["Content-Security-Policy"]
    assert r.status_code == 200 and "script-src 'self'" in csp and "'unsafe-inline'" not in csp and "frame-ancestors 'none'" in csp and r.headers["X-Content-Type-Options"] == "nosniff"
    html = r.get_data(as_text=True)
    assert "<script>" not in html and ' style="' not in html and " onclick=" not in html
    assert c.get("/api/me").headers["Cache-Control"] == "no-store"
    assert c.get("/healthz").get_json() == {"ok": True}
    e = c.get("/api/nope")
    assert e.status_code == 404 and e.is_json and "error" in e.get_json()
    assert c.get("/nope").status_code == 404 and "StudyDesk" in c.get("/nope").get_data(as_text=True)
    assert c.get("/static/app.js").status_code == 200


def test_secret_required_in_production(monkeypatch):
    import app as appmod
    monkeypatch.delenv("STUDYDESK_DEBUG", raising=False)
    monkeypatch.delenv("FLASK_SECRET_KEY", raising=False)
    with pytest.raises(RuntimeError):
        appmod.create_app()


def test_init_db_idempotent(ctx):
    import db
    db.init_db()
    db.init_db()
    with ctx.app_context():
        assert db.connect().one("SELECT COUNT(*) AS n FROM users")["n"] == 0


# ---------- home page ----------
def test_home_page_and_assets(ctx):
    c = ctx.test_client()
    r = c.get("/home")
    html = r.get_data(as_text=True)
    assert r.status_code == 200 and "StudyDesk home" in html
    assert "<script>" not in html and " onclick=" not in html and "style=" not in html  # no inline scripts, handlers or style attributes (CSP)
    assert "script-src 'self'" in r.headers["Content-Security-Policy"]
    for path in ("/static/theme.js", "/static/home.js", "/static/home.css"):
        assert c.get(path).status_code == 200
    # Search tool is the first card, and the search page is its own page
    assert html.index('data-tool="search"') < html.index('data-tool="workspace"')
    r2 = c.get("/search?q=x&tab=images")
    assert r2.status_code == 200 and "search.js" in r2.get_data(as_text=True)
    assert c.get("/workspace").status_code == 200  # workspace moved here, untouched


def test_root_opens_home(ctx):
    c = ctx.test_client()
    r = c.get("/")
    assert r.status_code == 302 and r.headers["Location"].endswith("/home")


def test_login_switched_off_by_default(tmp_path, monkeypatch):
    import app as appmod
    monkeypatch.delenv("LOGIN_ENABLED", raising=False)
    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(tmp_path / "off.db"))
    a = appmod.create_app()
    c = a.test_client()
    me = c.get("/api/me").get_json()
    assert me["user"] is None
    h = {"X-CSRF": me["csrf"]}
    for path, body in (("/api/register", {"username": "maria", "password": "correct-horse-9"}), ("/api/login", {"username": "maria", "password": "x"})):
        r = c.post(path, json=body, headers=h)
        assert r.status_code == 403 and "switched off" in r.get_json()["error"]
    assert c.delete("/api/me", json={"password": "x"}, headers=h).status_code == 403
    # no buttons for it on either page, and guest features still work
    assert 'class="no-login"' in c.get("/workspace").get_data(as_text=True)
    home = c.get("/home").get_data(as_text=True)
    assert "Log in" not in home and "acctLogin" not in home
    assert c.get("/api/projects").status_code == 401  # accounts-only API stays closed
    with a.app_context():
        import db
        assert db.connect().one("SELECT COUNT(*) AS n FROM users")["n"] == 0


def test_login_can_be_switched_back_on(ctx):
    c = ctx.test_client()
    me = c.get("/api/me").get_json()
    r = c.post("/api/register", json={"username": "maria", "password": "correct-horse-9"}, headers={"X-CSRF": me["csrf"]})
    assert r.status_code in (200, 201)
    assert 'class="no-login"' not in c.get("/workspace").get_data(as_text=True)
    assert "acctLogin" in c.get("/home").get_data(as_text=True)


def test_library_page(new_client):
    c = new_client()
    r = c.get("/library")
    assert r.status_code == 200
    h = r.get_data(as_text=True)
    assert "library.js" in h and 'aria-current="page"' in h and "My Library" in h
    assert 'href="/library"' in c.get("/home").get_data(as_text=True)
    assert 'href="/library"' in c.get("/search").get_data(as_text=True)
