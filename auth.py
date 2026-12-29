"""Accounts: username + password only (no email collected), CSRF token, login limits."""
import hmac
import re
import secrets
from functools import wraps

from flask import Blueprint, abort, current_app, g, jsonify, request, session
from werkzeug.security import check_password_hash, generate_password_hash

from db import db, new_id, now, rate_hit, sortable_id

bp = Blueprint("auth", __name__)
USERNAME = re.compile(r"^[a-z0-9_]{3,24}$")
COMMON = {"password", "12345678", "123456789", "qwertyui", "iloveyou", "password1", "11111111", "abcd1234"}
# hash used to spend the same time when a username does not exist
DUMMY_HASH = generate_password_hash("not-a-real-password")


def client_ip():
    return request.remote_addr or "unknown"


def err(msg, code=400, **extra):
    return jsonify(error=msg, **extra), code


def csrf_token():
    if "csrf" not in session:
        session["csrf"] = secrets.token_urlsafe(24)
    return session["csrf"]


def check_csrf():
    sent = request.headers.get("X-CSRF", "")
    want = session.get("csrf", "")
    if not want or not hmac.compare_digest(sent, want):
        abort(403, "Missing or wrong security token. Reload the page.")


def current_user():
    if "user" in g:
        return g.user
    if not current_app.config.get("LOGIN_ENABLED"):
        g.user = None
        return None
    uid = session.get("uid")
    g.user = db().one("SELECT id, username FROM users WHERE id = ?", (uid,)) if uid else None
    return g.user


def is_admin(u):
    import os
    a = os.environ.get("ADMIN_USERNAME", "").strip().lower()
    return bool(u and a and u["username"] == a)


def login_required(f):
    @wraps(f)
    def w(*a, **k):
        if not current_user():
            return err("Please log in.", 401)
        return f(*a, **k)
    return w


def body():
    d = request.get_json(silent=True)
    if not isinstance(d, dict):
        abort(400, "Send JSON.")
    return d


def public(u):
    return {"id": u["id"], "username": u["username"], "admin": is_admin(u)} if u else None


@bp.before_app_request
def login_gate():
    """While LOGIN_ENABLED is not 1, nobody can register, log in or delete an account."""
    if current_app.config.get("LOGIN_ENABLED"):
        return
    if request.path in ("/api/register", "/api/login") or (request.path == "/api/me" and request.method == "DELETE"):
        abort(403, "Accounts are switched off for now. You can use StudyDesk without one.")


@bp.before_app_request
def csrf_gate():
    if request.path.startswith("/api/") and request.method in ("POST", "PUT", "PATCH", "DELETE"):
        check_csrf()


@bp.get("/api/me")
def me():
    return jsonify(user=public(current_user()), csrf=csrf_token())


@bp.post("/api/register")
def register():
    c = db()
    if not rate_hit(c, "reg:" + client_ip(), 8, 3600):
        return err("Too many sign-ups from this network. Try again later.", 429)
    d = body()
    name = str(d.get("username", "")).strip().lower()
    pw = str(d.get("password", ""))
    if not USERNAME.match(name):
        return err("Username: 3 to 24 characters, only a-z, 0-9 and _.")
    if not (8 <= len(pw) <= 128) or pw.lower() in COMMON or pw.lower() == name:
        return err("Password: 8 to 128 characters, and not an easy one like “password”.")
    if c.one("SELECT 1 AS x FROM users WHERE username = ?", (name,)):
        return err("That username is taken.", 409)
    uid = new_id()
    c.run("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)", (uid, name, generate_password_hash(pw), now()))
    pid = sortable_id()
    c.run("INSERT INTO projects (id, user_id, name, notes, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?)", (pid, uid, "My first project", now(), now()))
    session.clear()
    session["uid"] = uid
    session["csrf"] = secrets.token_urlsafe(24)
    session.permanent = True
    g.pop("user", None)
    return jsonify(user=public({"id": uid, "username": name}), csrf=session["csrf"]), 201


@bp.post("/api/login")
def login():
    c = db()
    d = body()
    name = str(d.get("username", "")).strip().lower()[:40]
    pw = str(d.get("password", ""))[:200]
    if not rate_hit(c, "login-ip:" + client_ip(), 15, 600) or not rate_hit(c, "login-user:" + name, 8, 600):
        # commit the counter even though we refuse
        c.commit()
        return err("Too many tries. Wait a few minutes and try again.", 429)
    row = c.one("SELECT id, username, password_hash FROM users WHERE username = ?", (name,))
    ok = check_password_hash(row["password_hash"] if row else DUMMY_HASH, pw)
    if not (row and ok):
        c.commit()
        return err("Wrong username or password.", 401)
    session.clear()
    session["uid"] = row["id"]
    session["csrf"] = secrets.token_urlsafe(24)
    session.permanent = True
    g.pop("user", None)
    return jsonify(user=public({"id": row["id"], "username": row["username"]}), csrf=session["csrf"])


@bp.post("/api/logout")
def logout():
    session.clear()
    g.pop("user", None)
    return jsonify(ok=True, csrf=csrf_token())


@bp.delete("/api/me")
@login_required
def delete_me():
    d = body()
    u = current_user()
    row = db().one("SELECT password_hash FROM users WHERE id = ?", (u["id"],))
    if not check_password_hash(row["password_hash"], str(d.get("password", ""))):
        return err("Wrong password.", 401)
    db().run("DELETE FROM users WHERE id = ?", (u["id"],))  # projects, pins, cards, history cascade
    session.clear()
    g.pop("user", None)
    return jsonify(ok=True, csrf=csrf_token())
