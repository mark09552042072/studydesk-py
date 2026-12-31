import os
import sys
from pathlib import Path

os.environ["STUDYDESK_NO_AUTOAPP"] = "1"
os.environ["STUDYDESK_DEBUG"] = "1"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402

import app as appmod  # noqa: E402
import pack  # noqa: E402
import upstream  # noqa: E402
from fixtures import fake_get_json, fake_fetch_image  # noqa: E402


@pytest.fixture
def ctx(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(tmp_path / "t.db"))
    monkeypatch.setenv("ADMIN_USERNAME", "boss")
    monkeypatch.setenv("LOGIN_ENABLED", "1")
    calls = []
    monkeypatch.setattr(upstream, "get_json", lambda url, params=None: fake_get_json(calls, url, params))
    monkeypatch.setattr(pack, "fetch_image", fake_fetch_image)
    import pics, sturch.core, sturch.engine, fixtures
    monkeypatch.setattr(sturch.core, "requests", fixtures.fake_requests())
    monkeypatch.setattr(sturch.core, "_arxiv_wait", lambda: True)
    monkeypatch.setattr(pics, "_http_get", fixtures.fake_http_get)
    monkeypatch.setattr(pics, "CACHE_DIR", str(tmp_path / "pics"))
    monkeypatch.setenv("PIXABAY_API_KEY", "test-key")
    monkeypatch.setattr(pics.time, "sleep", lambda s: None)
    fixtures.FAIL.clear(); fixtures.SENT.clear()
    for d in (sturch.engine._SRC_CACHE, sturch.core._AX_CACHE, pics._cache, pics._info):
        d.clear()
    a = appmod.create_app()
    a.config["TESTING"] = True
    a.calls = calls
    return a


class Client:
    def __init__(self, app):
        self.c = app.test_client()
        self.csrf = ""
        self.refresh()

    def refresh(self):
        self.csrf = self.c.get("/api/me").get_json()["csrf"]

    def _h(self, extra=None):
        h = {"X-CSRF": self.csrf}
        h.update(extra or {})
        return h

    def get(self, p, **k):
        return self.c.get(p, **k)

    def post(self, p, j=None, **k):
        return self.c.post(p, json=j if j is not None else {}, headers=self._h(), **k)

    def put(self, p, j):
        return self.c.put(p, json=j, headers=self._h())

    def delete(self, p, j=None):
        return self.c.delete(p, json=j, headers=self._h()) if j is not None else self.c.delete(p, headers=self._h())

    def register(self, name, pw="correct-horse-9"):
        r = self.post("/api/register", {"username": name, "password": pw})
        if r.status_code in (200, 201):
            self.csrf = r.get_json()["csrf"]
        return r

    def login(self, name, pw="correct-horse-9"):
        r = self.post("/api/login", {"username": name, "password": pw})
        if r.status_code == 200:
            self.csrf = r.get_json()["csrf"]
        return r


@pytest.fixture
def new_client(ctx):
    return lambda: Client(ctx)


@pytest.fixture(autouse=True)
def sql_log(monkeypatch):
    """When SQL_LOG is set, write every SQL statement the app runs to that file
    (tests/pg_check.py then asks a real PostgreSQL to parse them)."""
    path = os.environ.get("SQL_LOG")
    if path:
        import db
        orig = db.Conn._sql

        def spy(self, sql):
            with open(path, "a", encoding="utf-8") as f:
                f.write(" ".join(sql.split()) + "\n")
            return orig(self, sql)
        monkeypatch.setattr(db.Conn, "_sql", spy)
    yield
