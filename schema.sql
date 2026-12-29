-- StudyDesk schema. Plain SQL that runs on both PostgreSQL (Supabase) and SQLite (local testing).
-- Ids are random text, times are epoch seconds, JSON is stored as text.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  notes       TEXT NOT NULL DEFAULT '',
  share_token TEXT UNIQUE,
  share_notes INTEGER NOT NULL DEFAULT 0,
  created_at  BIGINT NOT NULL,
  updated_at  BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);

CREATE TABLE IF NOT EXISTS pinned_papers (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  pos        INTEGER NOT NULL,
  title      TEXT NOT NULL,
  doi        TEXT,
  data       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_papers_project ON pinned_papers(project_id);

CREATE TABLE IF NOT EXISTS pinned_images (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  pos        INTEGER NOT NULL,
  title      TEXT NOT NULL,
  data       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_images_project ON pinned_images(project_id);

CREATE TABLE IF NOT EXISTS flashcards (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  pos        INTEGER NOT NULL,
  front      TEXT NOT NULL,
  back       TEXT NOT NULL,
  box        INTEGER NOT NULL DEFAULT 1,   -- review box 1 to 5 (cards you know move up)
  due        BIGINT NOT NULL DEFAULT 0     -- day number when the card is due again
);
CREATE INDEX IF NOT EXISTS idx_cards_project ON flashcards(project_id);

CREATE TABLE IF NOT EXISTS search_history (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query      TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_history_user ON search_history(user_id, created_at);

CREATE TABLE IF NOT EXISTS search_cache (
  cache_key  TEXT PRIMARY KEY,
  payload    TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS news (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  author     TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_events (
  bucket TEXT NOT NULL,
  ts     BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_bucket ON rate_events(bucket, ts);
