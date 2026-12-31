"""JSON API: search, graph, projects, sharing, history, news."""
import json
import re
from flask import Blueprint, Response, abort, jsonify, request

import cite as C
import pack
import pics
import upstream
from auth import body, current_user, err, is_admin, login_required
from db import db, new_id, now, rate_hit, sortable_id

bp = Blueprint("api", __name__)
OA_ID = re.compile(r"^W\d{3,12}$")
TOKEN = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
LIC = {"PD", "BY", "BY-SA", "PIX", "other"}


def ip():
    return request.remote_addr or "unknown"


def query_arg():
    q = re.sub(r"\s+", " ", request.args.get("q", "")).strip()
    if not (2 <= len(q) <= 200):
        abort(400, "Type 2 to 200 characters to search.")
    return q


def throttle(kind, limit=40):
    if not rate_hit(db(), kind + ":" + ip(), limit, 600):
        abort(429, "You are searching very fast. Wait a minute and try again.")


# ---------------- search ----------------
@bp.get("/api/search/papers")
def search_papers():
    q = query_arg()
    throttle("search")
    f = upstream.clean_filters({k: request.args.get(k) for k in ("from", "to", "sort", "kind", "where", "oa", "sources", "country")})
    try:
        page = max(1, min(int(request.args.get("page", "1")), 20))
    except ValueError:
        page = 1
    out = upstream.cached(db(), "papers:" + q.lower() + "|" + upstream.filter_key(f, page), lambda: upstream.search_papers(q, f, page))
    u = current_user()
    if u and page == 1:
        c = db()
        last = c.one("SELECT query FROM search_history WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1", (u["id"],))
        if not last or last["query"].lower() != q.lower():
            c.run("INSERT INTO search_history (id, user_id, query, created_at) VALUES (?, ?, ?, ?)", (sortable_id(), u["id"], q, now()))
            c.run("DELETE FROM search_history WHERE user_id = ? AND id NOT IN "
                  "(SELECT id FROM search_history WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100)", (u["id"], u["id"]))
    return jsonify(out)


@bp.get("/api/search/images")
def search_images():
    q = query_arg()
    throttle("search")
    try:
        page = max(1, min(int(request.args.get("page", "1")), 20))
    except ValueError:
        page = 1
    return jsonify(pics.search_images(q, {k: request.args.get(k) for k in ("src", "type", "ori", "cat")}, page))


@bp.get("/api/graph/<oa_id>")
def graph(oa_id):
    if not OA_ID.match(oa_id):
        abort(400, "Bad paper id.")
    throttle("graph", 30)
    try:
        return jsonify(upstream.cached(db(), "graph:" + oa_id, lambda: upstream.graph(oa_id)))
    except Exception:
        return err("OpenAlex did not answer. Try again in a moment.", 502)


@bp.get("/api/work/<oa_id>")
def work(oa_id):
    if not OA_ID.match(oa_id):
        abort(400, "Bad paper id.")
    throttle("graph", 30)
    try:
        return jsonify(paper=upstream.fetch_work(oa_id))
    except Exception:
        return err("OpenAlex did not answer. Try again in a moment.", 502)


# ---------------- cleaning what the browser sends ----------------
def s(x, n):
    return str(x if x is not None else "")[:n]


def https(x):
    return upstream.safe_url(x)[:600]


def own_or_https(x):
    """An https link, or one of our own picture links (/img/<id>/<size>)."""
    x = str(x or "")
    return x if re.fullmatch(r"/img/(\d{1,12}|ov_[0-9a-f-]{36})/(prev|small|large)", x) else https(x)


def num(x, lo=0, hi=10**9):
    try:
        return max(lo, min(hi, int(x)))
    except (TypeError, ValueError):
        return 0


def clean_paper(p):
    if not isinstance(p, dict):
        return None
    title = s(p.get("title"), 400).strip()
    if not title:
        return None
    return {"oa": s(p.get("oa"), 20) if OA_ID.match(s(p.get("oa"), 20)) else "", "doi": s(p.get("doi"), 200).lower(), "title": title,
            "authors": [{"given": s(a.get("given"), 80), "family": s(a.get("family"), 120)} for a in (p.get("authors") or [])[:60] if isinstance(a, dict) and a.get("family")],
            "year": s(p.get("year"), 10), "venue": s(p.get("venue"), 300), "cited": num(p.get("cited")), "abstract": s(p.get("abstract"), 6000),
            "pdf": https(p.get("pdf")), "url": https(p.get("url")),
            "type": s(p.get("type"), 40), "refs": [x for x in (p.get("refs") or [])[:40] if isinstance(x, str) and OA_ID.match(x)],
            "related": [x for x in (p.get("related") or [])[:40] if isinstance(x, str) and OA_ID.match(x)], "src": s(p.get("src"), 60)}


def clean_image(i):
    if not isinstance(i, dict) or not own_or_https(i.get("thumb")):
        return None
    lc = s(i.get("lc"), 10)
    return {"src": s(i.get("src"), 60), "title": s(i.get("title"), 200) or "Untitled", "creator": s(i.get("creator"), 200), "year": s(i.get("year"), 10),
            "license": s(i.get("license"), 200), "lc": lc if lc in LIC else "other", "thumb": own_or_https(i.get("thumb")), "full": own_or_https(i.get("full")),
            "page": https(i.get("page")), "w": num(i.get("w"), 0, 100000), "h": num(i.get("h"), 0, 100000)}


def clean_card(c):
    if not isinstance(c, dict):
        return None
    f, b = s(c.get("f"), 300).strip(), s(c.get("b"), 500).strip()
    return {"f": f, "b": b, "box": max(1, min(5, num(c.get("box"), 1, 5) or 1)), "due": num(c.get("due"), 0, 10**7)} if f and b else None


# ---------------- projects ----------------
def own_project(pid):
    u = current_user()
    row = db().one("SELECT * FROM projects WHERE id = ? AND user_id = ?", (pid, u["id"]))
    if not row:
        abort(404, "Project not found.")
    return row


def load_project(row):
    c = db()
    papers = [json.loads(r["data"]) for r in c.all("SELECT data FROM pinned_papers WHERE project_id = ? ORDER BY pos", (row["id"],))]
    images = [json.loads(r["data"]) for r in c.all("SELECT data FROM pinned_images WHERE project_id = ? ORDER BY pos", (row["id"],))]
    cards = [{"f": r["front"], "b": r["back"], "box": r["box"], "due": r["due"]} for r in c.all("SELECT front, back, box, due FROM flashcards WHERE project_id = ? ORDER BY pos", (row["id"],))]
    return {"id": row["id"], "name": row["name"], "notes": row["notes"], "papers": papers, "images": images, "cards": cards,
            "share": {"token": row["share_token"], "notes": bool(row["share_notes"])} if row["share_token"] else None}


@bp.get("/api/projects")
@login_required
def list_projects():
    rows = db().all("SELECT id, name, updated_at FROM projects WHERE user_id = ? ORDER BY created_at, id", (current_user()["id"],))
    return jsonify(projects=rows)


@bp.post("/api/projects")
@login_required
def create_project():
    d = body()
    name = s(d.get("name"), 60).strip()
    if not name:
        return err("Give the project a name.")
    c = db()
    n = c.one("SELECT COUNT(*) AS n FROM projects WHERE user_id = ?", (current_user()["id"],))["n"]
    if n >= 30:
        return err("You can have up to 30 projects. Delete one first.", 400)
    pid = sortable_id()
    c.run("INSERT INTO projects (id, user_id, name, notes, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?)", (pid, current_user()["id"], name, now(), now()))
    return jsonify(load_project(own_project(pid))), 201


@bp.get("/api/projects/<pid>")
@login_required
def get_project(pid):
    return jsonify(load_project(own_project(pid)))


@bp.put("/api/projects/<pid>")
@login_required
def save_project(pid):
    """Partial save: only the sections present in the body are replaced."""
    own_project(pid)
    d = body()
    c = db()
    if "name" in d:
        name = s(d["name"], 60).strip()
        if name:
            c.run("UPDATE projects SET name = ? WHERE id = ?", (name, pid))
    if "notes" in d:
        c.run("UPDATE projects SET notes = ? WHERE id = ?", (s(d["notes"], 100000), pid))
    if "papers" in d:
        items = [x for x in (clean_paper(p) for p in (d["papers"] or [])[:200]) if x]
        c.run("DELETE FROM pinned_papers WHERE project_id = ?", (pid,))
        c.insert_many("pinned_papers", ["id", "project_id", "pos", "title", "doi", "data"], [(new_id(), pid, i, x["title"], x["doi"] or None, json.dumps(x)) for i, x in enumerate(items)])
    if "images" in d:
        items = [x for x in (clean_image(p) for p in (d["images"] or [])[:200]) if x]
        c.run("DELETE FROM pinned_images WHERE project_id = ?", (pid,))
        c.insert_many("pinned_images", ["id", "project_id", "pos", "title", "data"], [(new_id(), pid, i, x["title"], json.dumps(x)) for i, x in enumerate(items)])
    if "cards" in d:
        items = [x for x in (clean_card(p) for p in (d["cards"] or [])[:500]) if x]
        c.run("DELETE FROM flashcards WHERE project_id = ?", (pid,))
        c.insert_many("flashcards", ["id", "project_id", "pos", "front", "back", "box", "due"], [(new_id(), pid, i, x["f"], x["b"], x["box"], x["due"]) for i, x in enumerate(items)])
    c.run("UPDATE projects SET updated_at = ? WHERE id = ?", (now(), pid))
    return jsonify(ok=True, updated_at=now())


@bp.delete("/api/projects/<pid>")
@login_required
def delete_project(pid):
    own_project(pid)
    c = db()
    if c.one("SELECT COUNT(*) AS n FROM projects WHERE user_id = ?", (current_user()["id"],))["n"] <= 1:
        return err("You need at least one project.", 400)
    c.run("DELETE FROM projects WHERE id = ?", (pid,))
    return jsonify(ok=True)


@bp.post("/api/projects/<pid>/share")
@login_required
def share_project(pid):
    import secrets
    row = own_project(pid)
    d = body()
    c = db()
    if not d.get("enable"):
        c.run("UPDATE projects SET share_token = NULL, share_notes = 0 WHERE id = ?", (pid,))
        return jsonify(share=None)
    token = row["share_token"] or secrets.token_urlsafe(16)
    c.run("UPDATE projects SET share_token = ?, share_notes = ? WHERE id = ?", (token, 1 if d.get("include_notes") else 0, pid))
    return jsonify(share={"token": token, "notes": bool(d.get("include_notes"))})


@bp.get("/api/projects/<pid>/pack.zip")
@login_required
def pack_zip(pid):
    row = own_project(pid)
    if not rate_hit(db(), "pack:" + current_user()["id"], 6, 600):
        abort(429, "Wait a few minutes before making another pack.")
    data = pack.build(load_project(row))
    return Response(data, mimetype="application/zip", headers={"Content-Disposition": 'attachment; filename="%s"' % pack.zip_name(row["name"])})


# ---------------- history ----------------
@bp.get("/api/history")
@login_required
def history():
    rows = db().all("SELECT id, query, created_at FROM search_history WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50", (current_user()["id"],))
    return jsonify(history=rows)


@bp.delete("/api/history")
@login_required
def clear_history():
    db().run("DELETE FROM search_history WHERE user_id = ?", (current_user()["id"],))
    return jsonify(ok=True)


@bp.delete("/api/history/<hid>")
@login_required
def delete_history(hid):
    db().run("DELETE FROM search_history WHERE id = ? AND user_id = ?", (hid, current_user()["id"]))
    return jsonify(ok=True)


# ---------------- news ----------------
@bp.get("/api/news")
def news():
    return jsonify(news=db().all("SELECT id, title, body, author, created_at FROM news ORDER BY created_at DESC, id DESC LIMIT 10"))


@bp.post("/api/news")
@login_required
def add_news():
    u = current_user()
    if not is_admin(u):
        abort(403, "Only the site admin can post news.")
    d = body()
    title, text = s(d.get("title"), 120).strip(), s(d.get("body"), 2000).strip()
    if not title or not text:
        return err("Add a title and some text.")
    nid = sortable_id()
    db().run("INSERT INTO news (id, title, body, author, created_at) VALUES (?, ?, ?, ?, ?)", (nid, title, text, u["username"], now()))
    return jsonify(ok=True, id=nid), 201


@bp.delete("/api/news/<nid>")
@login_required
def delete_news(nid):
    if not is_admin(current_user()):
        abort(403, "Only the site admin can remove news.")
    db().run("DELETE FROM news WHERE id = ?", (nid,))
    return jsonify(ok=True)
