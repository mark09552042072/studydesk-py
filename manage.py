"""Small admin commands.   python manage.py init-db   |   python manage.py stats"""
import os
import sys

os.environ.setdefault("STUDYDESK_NO_AUTOAPP", "1")
import db  # noqa: E402


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "init-db":
        db.init_db()
        print("Tables are ready.")
    elif cmd == "stats":
        c = db.connect()
        for t in ("users", "projects", "pinned_papers", "pinned_images", "flashcards", "search_history", "news"):
            print(t, c.one("SELECT COUNT(*) AS n FROM " + t)["n"])
        c.close()
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
