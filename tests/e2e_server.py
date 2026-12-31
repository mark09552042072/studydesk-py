"""Runs the real app on port 5055 with the four outside services replaced by fixtures, for the browser test."""
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ.update(STUDYDESK_DEBUG="1", STUDYDESK_NO_AUTOAPP="1", ADMIN_USERNAME="boss", LOGIN_ENABLED=os.environ.get("LOGIN_ENABLED", "1"), DATABASE_URL="sqlite:///" + tempfile.mkdtemp() + "/e2e.db")

import app as appmod  # noqa: E402
import pack  # noqa: E402
import upstream  # noqa: E402
import fixtures  # noqa: E402

calls = []
import pics  # noqa: E402
import sturch.core  # noqa: E402
os.environ["PIXABAY_API_KEY"] = "test-key"
pics.CACHE_DIR = tempfile.mkdtemp()
import time as _t, types as _ty  # noqa: E402
pics.time = _ty.SimpleNamespace(time=_t.time, sleep=lambda s: None)
pics._http_get = fixtures.fake_http_get
sturch.core.requests = fixtures.fake_requests()
sturch.core._arxiv_wait = lambda: True
upstream.get_json = lambda url, params=None: fixtures.fake_get_json(calls, url, params)
pack.fetch_image = fixtures.fake_fetch_image
appmod.create_app().run(port=5055, threaded=True)
