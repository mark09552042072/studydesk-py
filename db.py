"""Tiny database layer.

One SQL dialect for both databases:
  * DATABASE_URL = postgresql://...  -> PostgreSQL (Supabase, Render Postgres) through psycopg 3
  * anything else / missing          -> SQLite file (local testing), default studydesk.db

Write queries with ? placeholders. They are turned into %s for PostgreSQL.
Every web request gets one connection and one transaction: committed if the
request worked, rolled back if it raised.
"""
import os
import re
import sqlite3
import time
import secrets
from pathlib import Path

from flask import g

BASE = Path(__file__).parent
TABLES = ["users", "projects", "pinned_papers", "pinned_images", "flashcards",
          "search_history", "search_cache", "news", "rate_events"]


def database_url():
    return os.environ.get("DATABASE_URL", "").strip()


def is_postgres(url=None):
    url = database_url() if url is None else url
    return url.startswith(("postgres://", "postgresql://"))


def new_id():
    return secrets.token_hex(12)


def sortable_id():
    """Random id that also sorts by creation time (used where several rows can share the same second)."""
    return "%012x" % int(time.time() * 1000) + secrets.token_hex(4)


def now():
    return int(time.time())


class Conn:
    """Wraps a raw connection so the rest of the app never cares which database it is."""

    def __init__(self, raw, pg):
        self.raw, self.pg = raw, pg

    def _sql(self, sql):
        return sql.replace("?", "%s") if self.pg else sql

    def all(self, sql, params=()):
        cur = self.raw.cursor()
        cur.execute(self._sql(sql), tuple(params))
        rows = cur.fetchall() if cur.description else []
        cols = [d[0] for d in cur.description] if cur.description else []
        out = [dict(r) if isinstance(r, (dict, sqlite3.Row)) else dict(zip(cols, r)) for r in rows]
        cur.close()
        return out

    def one(self, sql, params=()):
        rows = self.all(sql, params)
        return rows[0] if rows else None

    def run(self, sql, params=()):
        cur = self.raw.cursor()
        cur.execute(self._sql(sql), tuple(params))
        n = cur.rowcount
        cur.close()
        return n

    def insert_many(self, table, cols, rows, chunk=100):
        """One INSERT with many VALUES tuples (fewer round trips to a remote database)."""
        for i in range(0, len(rows), chunk):
            part = rows[i:i + chunk]
            if not part:
                continue
            ph = "(" + ", ".join("?" * len(cols)) + ")"
            flat = [v for r in part for v in r]
            self.run("INSERT INTO %s (%s) VALUES %s" % (table, ", ".join(cols), ", ".join([ph] * len(part))), flat)

    def commit(self):
        self.raw.commit()

    def rollback(self):
        self.raw.rollback()

    def close(self):
        self.raw.close()


def connect():
    url = database_url()
    if is_postgres(url):
        import psycopg  # imported only when PostgreSQL is used
        from psycopg.rows import dict_row
        # prepare_threshold=None: needed for Supabase's transaction pooler (pgbouncer)
        raw = psycopg.connect(url, row_factory=dict_row, connect_timeout=10, prepare_threshold=None)
        return Conn(raw, True)
    path = url.replace("sqlite:///", "", 1) if url.startswith("sqlite:///") else str(BASE / "studydesk.db")
    raw = sqlite3.connect(path, timeout=10)
    raw.row_factory = sqlite3.Row
    raw.execute("PRAGMA foreign_keys = ON")
    return Conn(raw, False)


def db():
    if "db" not in g:
        g.db = connect()
    return g.db


def close_db(exc):
    c = g.pop("db", None)
    if c is None:
        return
    try:
        c.rollback() if exc else c.commit()
    finally:
        c.close()


def statements():
    text = (BASE / "schema.sql").read_text(encoding="utf-8")
    text = re.sub(r"--[^\n]*", "", text)
    return [s.strip() for s in text.split(";") if s.strip()]


def init_db():
    """Create tables if they are missing. Safe to run many times."""
    c = connect()
    try:
        if c.pg:
            c.run("SELECT pg_advisory_xact_lock(72018411)")  # several workers starting together: one at a time
        for s in statements():
            c.run(s)
        if c.pg:
            # Supabase exposes the public schema through its own API. Row level security
            # with no policies keeps anonymous visitors out. This server connects with the
            # database owner role and is not affected.
            for t in TABLES:
                c.run("ALTER TABLE %s ENABLE ROW LEVEL SECURITY" % t)
        c.commit()
    finally:
        c.close()


def rate_hit(c, bucket, limit, window):
    """Return True if allowed. Counts events in the last `window` seconds, stored in the database
    so it works with several server workers."""
    t = now()
    row = c.one("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = ? AND ts > ?", (bucket, t - window))
    if row and row["n"] >= limit:
        return False
    c.run("INSERT INTO rate_events (bucket, ts) VALUES (?, ?)", (bucket, t))
    if secrets.randbelow(50) == 0:
        c.run("DELETE FROM rate_events WHERE ts < ?", (t - 86400,))
    return True
