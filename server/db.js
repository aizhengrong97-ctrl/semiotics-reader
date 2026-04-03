const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'database.sqlite'));

db.pragma('journal_mode = WAL');

// Migrations
try { db.exec('ALTER TABLE paragraphs ADD COLUMN is_cleaned INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec("ALTER TABLE paragraphs ADD COLUMN para_type TEXT NOT NULL DEFAULT 'body'"); } catch {}
try { db.exec('ALTER TABLE papers ADD COLUMN keywords TEXT'); } catch {}
try { db.exec('ALTER TABLE papers ADD COLUMN last_opened_at INTEGER'); } catch {}
try { db.exec('ALTER TABLE papers ADD COLUMN read_count INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE paragraphs ADD COLUMN img_path TEXT'); } catch {}
try { db.exec('ALTER TABLE papers ADD COLUMN category TEXT'); } catch {}
try { db.exec('ALTER TABLE papers ADD COLUMN is_ocr INTEGER NOT NULL DEFAULT 0'); } catch {}

// Shelves
db.exec(`
  CREATE TABLE IF NOT EXISTS shelves (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE IF NOT EXISTS shelf_papers (
    shelf_id INTEGER NOT NULL REFERENCES shelves(id) ON DELETE CASCADE,
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    PRIMARY KEY (shelf_id, paper_id)
  );
`);

db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS papers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    authors     TEXT,
    year        INTEGER,
    journal     TEXT,
    doi         TEXT,
    abstract    TEXT,
    source_type TEXT NOT NULL CHECK(source_type IN ('pdf','url')),
    source_path TEXT,
    source_url  TEXT,
    language    TEXT DEFAULT 'en',
    created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS paragraphs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id        INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    seq             INTEGER NOT NULL,
    content         TEXT NOT NULL,
    translation_zh  TEXT,
    page_number     INTEGER,
    section_heading TEXT,
    char_count      INTEGER,
    UNIQUE(paper_id, seq)
  );

  CREATE INDEX IF NOT EXISTS idx_paragraphs_paper_id ON paragraphs(paper_id);

  CREATE TABLE IF NOT EXISTS annotations (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    paragraph_id INTEGER NOT NULL REFERENCES paragraphs(id) ON DELETE CASCADE,
    paper_id     INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    tag          TEXT NOT NULL CHECK(tag IN ('想法','疑问','关联')),
    content      TEXT NOT NULL,
    created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE INDEX IF NOT EXISTS idx_annotations_paragraph ON annotations(paragraph_id);
  CREATE INDEX IF NOT EXISTS idx_annotations_paper ON annotations(paper_id);

  CREATE TABLE IF NOT EXISTS terms (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    term        TEXT NOT NULL UNIQUE COLLATE NOCASE,
    category    TEXT NOT NULL CHECK(category IN ('theory','name','concept')),
    definition  TEXT,
    source_ref  TEXT,
    created_at  INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS links (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    para_a_id    INTEGER NOT NULL REFERENCES paragraphs(id) ON DELETE CASCADE,
    para_b_id    INTEGER NOT NULL REFERENCES paragraphs(id) ON DELETE CASCADE,
    link_type    TEXT NOT NULL CHECK(link_type IN ('echoes','contradicts','extends','exemplifies','questions')),
    note         TEXT,
    ai_generated INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK(para_a_id != para_b_id)
  );

  CREATE INDEX IF NOT EXISTS idx_links_para_a ON links(para_a_id);

  CREATE INDEX IF NOT EXISTS idx_links_para_b ON links(para_b_id);

  CREATE TABLE IF NOT EXISTS ai_jobs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    job_type    TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id   INTEGER NOT NULL,
    status      TEXT NOT NULL DEFAULT 'pending'
                     CHECK(status IN ('pending','running','done','error')),
    result      TEXT,
    error       TEXT,
    created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
  );
`);

module.exports = db;
