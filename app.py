"""StudyDesk: research workspace for students. Flask + SQL."""
import json
import os
import re
from datetime import timedelta

from flask import Flask, abort, jsonify, redirect, render_template, request, url_for
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix

import api
import pics
import auth
import cite as C
import db as database
import highlight as H

CSP = ("default-src 'self'; script-src 'self'; style-src 'self'; "
       "img-src 'self' data: https://upload.wikimedia.org https://images-assets.nasa.gov; "
       "connect-src 'self' https://upload.wikimedia.org https://images-assets.nasa.gov; "
       "base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'")


def create_app():
    app = Flask(__name__)
    dev = os.environ.get("STUDYDESK_DEBUG") == "1"
    secret = os.environ.get("FLASK_SECRET_KEY", "")
    if not secret:
        if not dev:
            raise RuntimeError("Set FLASK_SECRET_KEY (a long random value) before starting. For local testing set STUDYDESK_DEBUG=1.")
        secret = "dev-only-not-secret"
    app.config.update(SECRET_KEY=secret, SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax", SESSION_COOKIE_SECURE=not dev,
                      PERMANENT_SESSION_LIFETIME=timedelta(days=30), MAX_CONTENT_LENGTH=2_000_000, JSON_SORT_KEYS=False)
    if os.environ.get("RENDER") or os.environ.get("TRUST_PROXY") == "1":
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    # Accounts are switched off unless LOGIN_ENABLED=1 (the code stays; only the door is closed).
    app.config["LOGIN_ENABLED"] = os.environ.get("LOGIN_ENABLED") == "1"
    app.teardown_appcontext(database.close_db)

    @app.context_processor
    def flags():
        return {"login_enabled": app.config["LOGIN_ENABLED"]}

    app.register_blueprint(auth.bp)
    app.register_blueprint(api.bp)
    app.register_blueprint(pics.bp)
    if os.environ.get("STUDYDESK_SKIP_INIT") != "1":
        database.init_db()

    @app.after_request
    def headers(r):
        r.headers["Content-Security-Policy"] = CSP
        r.headers["X-Content-Type-Options"] = "nosniff"
        r.headers["Referrer-Policy"] = "no-referrer"
        r.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        if not dev:
            r.headers["Strict-Transport-Security"] = "max-age=31536000"
        if request.path.startswith("/api/"):
            r.headers["Cache-Control"] = "no-store"
        return r

    @app.get("/")
    def root():
        return redirect(url_for("home"))

    @app.get("/workspace")
    def workspace():
        return render_template("index.html")

    @app.get("/home")
    def home():
        return render_template("home.html")

    @app.get("/library")
    def library():
        return render_template("library.html")

    @app.get("/search")
    def search_page():
        return render_template("search.html")

    @app.get("/healthz")
    def healthz():
        database.db().one("SELECT 1 AS ok")
        return jsonify(ok=True)

    @app.get("/s/<token>")
    def shared(token):
        if not re.fullmatch(r"[A-Za-z0-9_-]{16,64}", token):
            abort(404)
        row = database.db().one("SELECT * FROM projects WHERE share_token = ?", (token,))
        if not row:
            abort(404)
        p = api.load_project(row)
        papers = []
        for x in sorted(p["papers"], key=C.sort_key):
            ss = H.sentences(x.get("abstract") or "")
            keys = H.pick_keys(ss, 3)
            papers.append({"p": x, "apa": C.cite(x, "apa"), "authors": ", ".join((a.get("given", "") + " " + a["family"]).strip() for a in x.get("authors", [])[:8]),
                           "sents": [(t, i in keys) for i, t in enumerate(ss)]})
        images = [{"im": i, "credit": C.attribution(i)} for i in p["images"]]
        resp = app.make_response(render_template("share.html", name=p["name"], papers=papers, images=images, cards=p["cards"], notes=p["notes"] if row["share_notes"] else ""))
        resp.headers["X-Robots-Tag"] = "noindex, nofollow"
        return resp

    @app.errorhandler(HTTPException)
    def http_error(e):
        if request.path.startswith("/api/"):
            return jsonify(error=e.description or e.name), e.code
        return render_template("error.html", code=e.code, msg=e.description), e.code

    @app.errorhandler(Exception)
    def crash(e):
        app.logger.exception("Unhandled error")
        if request.path.startswith("/api/"):
            return jsonify(error="Something went wrong on our side. Try again."), 500
        return render_template("error.html", code=500, msg="Something went wrong on our side."), 500

    return app


app = create_app() if os.environ.get("STUDYDESK_NO_AUTOAPP") != "1" else None
