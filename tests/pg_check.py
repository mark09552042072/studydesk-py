"""Ask a real PostgreSQL to parse every SQL statement the app ran during the tests.

  1. SQL_LOG=/tmp/sql.log python3 -m pytest tests
  2. python3 tests/pg_check.py /tmp/sql.log "psql -h /tmp/pgtest -p 54329 -U postgres"

Creates a scratch database, applies schema.sql the same way init_db() does for PostgreSQL
(including row level security), then PREPAREs each distinct statement (names, types and syntax are
checked against the real tables), and finally runs a few behaviours that differ between databases.
"""
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import db  # noqa: E402

log, psql = sys.argv[1], sys.argv[2].split()
DB = "studydesk_check"


def run(sql, dbname="postgres"):
    p = subprocess.run(psql + ["-v", "ON_ERROR_STOP=1", "-q", "-X", "-d", dbname, "-f", "-"], input=sql, text=True, capture_output=True)
    return p.returncode, (p.stdout + p.stderr).strip()


run("DROP DATABASE IF EXISTS %s" % DB)
assert run("CREATE DATABASE %s" % DB)[0] == 0
schema = ";\n".join(db.statements()) + ";\n" + "".join("ALTER TABLE %s ENABLE ROW LEVEL SECURITY;\n" % t for t in db.TABLES)
rc, out = run(schema, DB)
print("schema applied:", "OK" if rc == 0 else out)
rc2, out2 = run(schema, DB)  # twice: must be safe to repeat
print("schema applied again (idempotent):", "OK" if rc2 == 0 else out2)

stmts = sorted({l.strip() for l in open(log) if l.strip() and l.split()[0].upper() in ("SELECT", "INSERT", "UPDATE", "DELETE")})  # DDL was applied above
bad = 0
for i, s in enumerate(stmts):
    n = [0]
    pg = re.sub(r"\?", lambda m: "$%d" % (n.__setitem__(0, n[0] + 1) or n[0]), s)
    rc, out = run("PREPARE s%d AS %s;" % (i, pg), DB)
    if rc:
        bad += 1
        print("REJECTED:", s[:150], "\n   ", out.splitlines()[-1] if out else "")
print("%d distinct statements, %d rejected by PostgreSQL" % (len(stmts), bad))

behave = r"""
INSERT INTO users VALUES ('u1','alice','h',1),('u2','bob','h',1);
INSERT INTO projects (id,user_id,name,created_at,updated_at) VALUES ('p1','u1','P',1,1);
INSERT INTO pinned_papers VALUES ('a','p1',0,'t',NULL,'{}'),('b','p1',1,'t2','10.1/x','{}');
INSERT INTO flashcards (id,project_id,pos,front,back) VALUES ('c1','p1',0,'f','b');
DO $$ BEGIN IF (SELECT box FROM flashcards WHERE id='c1') <> 1 OR (SELECT due FROM flashcards WHERE id='c1') <> 0 THEN RAISE EXCEPTION 'card defaults wrong'; END IF; END $$;
INSERT INTO search_cache VALUES ('k','one',1) ON CONFLICT (cache_key) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at;
INSERT INTO search_cache VALUES ('k','two',2) ON CONFLICT (cache_key) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at;
DO $$ BEGIN IF (SELECT payload FROM search_cache WHERE cache_key='k') <> 'two' THEN RAISE EXCEPTION 'upsert failed'; END IF; END $$;
INSERT INTO search_history VALUES ('h1','u1','q1',1),('h2','u1','q2',2),('h3','u1','q3',3);
DELETE FROM search_history WHERE user_id = 'u1' AND id NOT IN (SELECT id FROM search_history WHERE user_id = 'u1' ORDER BY created_at DESC, id DESC LIMIT 2);
DO $$ BEGIN IF (SELECT COUNT(*) FROM search_history) <> 2 THEN RAISE EXCEPTION 'history trim failed'; END IF; END $$;
DO $$ BEGIN BEGIN INSERT INTO users VALUES ('u3','alice','h',1); RAISE EXCEPTION 'duplicate username allowed'; EXCEPTION WHEN unique_violation THEN NULL; END; END $$;
DELETE FROM users WHERE id = 'u1';
DO $$ BEGIN IF (SELECT COUNT(*) FROM projects)+(SELECT COUNT(*) FROM pinned_papers)+(SELECT COUNT(*) FROM flashcards)+(SELECT COUNT(*) FROM search_history) <> 0 THEN RAISE EXCEPTION 'cascade failed'; END IF; END $$;
"""
rc, out = run(behave, DB)
print("upsert / trim / unique / cascade behaviour:", "OK" if rc == 0 else out)
rc, out = run("SELECT count(*) FROM pg_tables WHERE schemaname='public' AND NOT rowsecurity", DB)
rc, out = subprocess.run(psql + ["-tAqX", "-d", DB, "-c", "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND NOT rowsecurity"], capture_output=True, text=True).stdout.strip(), ""
print("tables WITHOUT row level security:", rc)
sys.exit(1 if bad else 0)
