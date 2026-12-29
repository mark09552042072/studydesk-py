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
upstream.get_json = lambda url, params=None: fixtures.fake_get_json(calls, url, params)
pack.fetch_image = fixtures.fake_fetch_image
appmod.create_app().run(port=5055, threaded=True)
