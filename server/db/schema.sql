-- StudyAI — schéma SQLite (version 1)
--
-- Principes :
--   * horodatages ISO 8601 UTC (texte) pour faciliter une future synchronisation ;
--   * suppressions en cascade depuis Matière > Chapitre > Ressource ;
--   * contraintes CHECK et JSON validés par SQLite pour refuser les données incohérentes ;
--   * le schéma est idempotent (CREATE ... IF NOT EXISTS) et rejoué à chaque ouverture.

PRAGMA foreign_keys = ON;

-- ─────────────────────────────────────────────────────────────────────────────
-- Bibliothèque : Matière > Chapitre > Ressource
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS subjects (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) > 0),
  position     INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  -- Corbeille : la ligne reste en base 30 jours. Le nom original est conservé
  -- dans deleted_name et `name` porte un marqueur unique le temps de la suppression.
  deleted_at   TEXT,
  deleted_name TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS chapters (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_id   INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  title        TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(title)) > 0),
  position     INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  deleted_at   TEXT,
  deleted_name TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (subject_id, title)
);

CREATE TABLE IF NOT EXISTS resources (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id        INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  title             TEXT NOT NULL CHECK (length(trim(title)) > 0),
  -- Type obligatoire à l'import : l'IA adapte son comportement à ce type.
  type              TEXT NOT NULL CHECK (type IN ('course', 'exercises', 'method_sheet', 'exam')),
  source_kind       TEXT NOT NULL DEFAULT 'file' CHECK (source_kind IN ('file', 'paste', 'seed')),
  original_filename TEXT,
  -- Nom du fichier dans data/uploads (jamais un chemin absolu).
  stored_filename   TEXT,
  mime_type         TEXT,
  file_size         INTEGER NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  -- Texte extrait ou Markdown saisi. Vide pour une image sans OCR.
  content           TEXT NOT NULL DEFAULT '',
  extraction_status TEXT NOT NULL DEFAULT 'ready' CHECK (extraction_status IN ('pending', 'ready', 'error')),
  extraction_error  TEXT,
  -- Mise en forme IA du texte importé (Markdown propre), sans écraser le brut `content`.
  formatted_content TEXT,
  format_status     TEXT NOT NULL DEFAULT 'none' CHECK (format_status IN ('none', 'pending', 'ready', 'error')),
  format_error      TEXT,
  format_progress   INTEGER NOT NULL DEFAULT 0 CHECK (format_progress >= 0 AND format_progress <= 100),
  format_provider   TEXT,
  format_model      TEXT,
  formatted_at      TEXT,
  -- Transcription IA des photos (import image → cours) : le Markdown transcrit est
  -- écrit dans `content`, l'image d'origine reste intacte dans `stored_filename`.
  transcription_status   TEXT NOT NULL DEFAULT 'none' CHECK (transcription_status IN ('none', 'pending', 'ready', 'error')),
  transcription_error    TEXT,
  transcription_provider TEXT,
  transcription_model    TEXT,
  transcribed_at         TEXT,
  position          INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  -- Corbeille : voir subjects.deleted_at / deleted_name.
  deleted_at        TEXT,
  deleted_name      TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (chapter_id, title),
  CHECK (source_kind <> 'file' OR stored_filename IS NOT NULL)
);

-- Progression de lecture : position de défilement (0 à 1) mémorisée côté serveur
-- pour retrouver le même endroit sur PC et sur Android.
CREATE TABLE IF NOT EXISTS reading_progress (
  resource_id INTEGER PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
  progress    REAL NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 1),
  completed   INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Découpage du contenu des ressources pour l'ancrage documentaire (sélection
-- des extraits pertinents selon le budget de tokens du provider).
CREATE TABLE IF NOT EXISTS resource_chunks (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_id    INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  chunk_index    INTEGER NOT NULL CHECK (chunk_index >= 0),
  content        TEXT NOT NULL CHECK (length(content) > 0),
  token_estimate INTEGER NOT NULL DEFAULT 0 CHECK (token_estimate >= 0),
  UNIQUE (resource_id, chunk_index)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Paramètres surchargeables depuis la page Paramètres (ex. clé 'ai')
-- Les secrets restent exclusivement dans .env et ne sont jamais stockés ici.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY CHECK (length(trim(key)) > 0),
  value      TEXT NOT NULL CHECK (json_valid(value)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Banque de questions et sessions de quiz
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS questions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id   INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  resource_id  INTEGER REFERENCES resources(id) ON DELETE SET NULL,
  type         TEXT NOT NULL CHECK (type IN ('qcm', 'true_false', 'fill_blank', 'definition')),
  difficulty   TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  prompt       TEXT NOT NULL CHECK (length(trim(prompt)) > 0),
  -- QCM : ["option A", "option B", ...]. Vrai/Faux : ["Vrai", "Faux"]. Sinon NULL.
  options_json TEXT CHECK (options_json IS NULL OR json_valid(options_json)),
  -- Réponse canonique et tolérances, ex. {"correctIndex": 2} ou {"answers": ["dérivée"]}.
  answer_json  TEXT NOT NULL CHECK (json_valid(answer_json)),
  explanation  TEXT NOT NULL DEFAULT '',
  origin       TEXT NOT NULL DEFAULT 'ai' CHECK (origin IN ('ai', 'chat', 'manual')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (type NOT IN ('qcm', 'true_false') OR options_json IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS quiz_sessions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id     INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('qcm', 'true_false', 'fill_blank', 'definition')),
  difficulty     TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  question_count INTEGER NOT NULL CHECK (question_count > 0),
  -- 'immediate' : correction après chaque question ; 'end' : correction en fin de série.
  feedback_mode  TEXT NOT NULL CHECK (feedback_mode IN ('immediate', 'end')),
  status         TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'abandoned')),
  correct_count  INTEGER NOT NULL DEFAULT 0 CHECK (correct_count >= 0),
  answered_count INTEGER NOT NULL DEFAULT 0 CHECK (answered_count >= 0),
  xp_earned      INTEGER NOT NULL DEFAULT 0 CHECK (xp_earned >= 0),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at   TEXT
);

CREATE TABLE IF NOT EXISTS quiz_session_questions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  INTEGER NOT NULL REFERENCES quiz_sessions(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL CHECK (position >= 0),
  -- Réponse de l'utilisateur (texte brut ou JSON selon le type de question).
  user_answer TEXT,
  is_correct  INTEGER CHECK (is_correct IS NULL OR is_correct IN (0, 1)),
  answered_at TEXT,
  UNIQUE (session_id, position),
  UNIQUE (session_id, question_id)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Révision guidée : répétition espacée des questions de quiz
-- Une question ratée entre dans la file le jour même ; chaque bonne réponse
-- repousse l'échéance (1, 3, 7 jours, puis intervalle × facilité).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS review_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id      INTEGER NOT NULL UNIQUE REFERENCES questions(id) ON DELETE CASCADE,
  chapter_id       INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  -- 'quiz_error' : créée à la réponse fausse ; 'backfill' : erreur antérieure importée.
  source           TEXT NOT NULL DEFAULT 'quiz_error' CHECK (source IN ('quiz_error', 'backfill')),
  status           TEXT NOT NULL DEFAULT 'learning' CHECK (status IN ('learning', 'review', 'mastered')),
  -- Facilité SM-2 simplifiée : +0,05 si juste, -0,2 si faux, bornée [1,3 ; 3,0].
  ease             REAL NOT NULL DEFAULT 2.5 CHECK (ease >= 1.3 AND ease <= 3.0),
  interval_days    INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0 AND interval_days <= 365),
  repetitions      INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
  lapses           INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0),
  -- Jour local (AAAA-MM-JJ) à partir duquel la question est due.
  due_day          TEXT NOT NULL CHECK (due_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  last_result      INTEGER CHECK (last_result IS NULL OR last_result IN (0, 1)),
  last_reviewed_at TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS review_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id       INTEGER REFERENCES review_items(id) ON DELETE SET NULL,
  question_id   INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  chapter_id    INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  correct       INTEGER NOT NULL CHECK (correct IN (0, 1)),
  reviewed_day  TEXT NOT NULL CHECK (reviewed_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  interval_days INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Exercices d'application et corrections IA
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS exercises (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id         INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  resource_id        INTEGER REFERENCES resources(id) ON DELETE SET NULL,
  -- Exercice d'origine quand celui-ci a été généré pour corriger une erreur.
  parent_exercise_id INTEGER REFERENCES exercises(id) ON DELETE SET NULL,
  title              TEXT NOT NULL CHECK (length(trim(title)) > 0),
  -- Énoncé Markdown + LaTeX.
  statement          TEXT NOT NULL CHECK (length(trim(statement)) > 0),
  difficulty         TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  origin             TEXT NOT NULL DEFAULT 'ai' CHECK (origin IN ('ai', 'similar', 'manual')),
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS exercise_submissions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  exercise_id   INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  answer_text   TEXT NOT NULL DEFAULT '',
  -- Photo de brouillon stockée dans data/uploads (nom de fichier uniquement).
  answer_image  TEXT,
  grade         REAL CHECK (grade IS NULL OR (grade >= 0 AND grade <= 20)),
  -- Barème point par point, points justes, erreurs, méthode attendue, corrigé.
  grading_json  TEXT CHECK (grading_json IS NULL OR json_valid(grading_json)),
  provider      TEXT,
  model         TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Chat tuteur contextuel
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS chat_threads (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id  INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  resource_id INTEGER REFERENCES resources(id) ON DELETE SET NULL,
  title       TEXT NOT NULL DEFAULT 'Nouvelle discussion' CHECK (length(trim(title)) > 0),
  -- 'socratic' : indices uniquement, sans livrer la réponse.
  mode        TEXT NOT NULL DEFAULT 'normal' CHECK (mode IN ('normal', 'socratic')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id  INTEGER NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content    TEXT NOT NULL CHECK (length(trim(content)) > 0),
  provider   TEXT,
  model      TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Gamification sobre : XP, niveaux (dérivés), série de jours (daily_activity)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS xp_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  action      TEXT NOT NULL CHECK (length(trim(action)) > 0),
  xp          INTEGER NOT NULL CHECK (xp > 0),
  source_type TEXT,
  source_id   INTEGER,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS daily_activity (
  -- Jour local de l'utilisateur, au format AAAA-MM-JJ.
  day          TEXT PRIMARY KEY CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  xp           INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  actions      INTEGER NOT NULL DEFAULT 0 CHECK (actions >= 0),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Index
-- ─────────────────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_subjects_deleted      ON subjects (deleted_at);
CREATE INDEX IF NOT EXISTS idx_chapters_deleted      ON chapters (deleted_at);
CREATE INDEX IF NOT EXISTS idx_resources_deleted     ON resources (deleted_at);
CREATE INDEX IF NOT EXISTS idx_reading_progress_at   ON reading_progress (updated_at);
CREATE INDEX IF NOT EXISTS idx_chapters_subject      ON chapters (subject_id, position);
CREATE INDEX IF NOT EXISTS idx_resources_chapter     ON resources (chapter_id, position);
CREATE INDEX IF NOT EXISTS idx_chunks_resource       ON resource_chunks (resource_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_questions_chapter     ON questions (chapter_id, type, difficulty);
CREATE INDEX IF NOT EXISTS idx_questions_resource    ON questions (resource_id);
CREATE INDEX IF NOT EXISTS idx_quiz_chapter          ON quiz_sessions (chapter_id, created_at);
CREATE INDEX IF NOT EXISTS idx_qsq_session           ON quiz_session_questions (session_id, position);
CREATE INDEX IF NOT EXISTS idx_qsq_question          ON quiz_session_questions (question_id);
CREATE INDEX IF NOT EXISTS idx_review_items_due      ON review_items (due_day, id);
CREATE INDEX IF NOT EXISTS idx_review_items_chapter  ON review_items (chapter_id);
CREATE INDEX IF NOT EXISTS idx_review_events_day     ON review_events (reviewed_day);
CREATE INDEX IF NOT EXISTS idx_review_events_item    ON review_events (item_id);
CREATE INDEX IF NOT EXISTS idx_exercises_chapter     ON exercises (chapter_id, created_at);
CREATE INDEX IF NOT EXISTS idx_exercises_resource    ON exercises (resource_id);
CREATE INDEX IF NOT EXISTS idx_submissions_exercise  ON exercise_submissions (exercise_id, created_at);
CREATE INDEX IF NOT EXISTS idx_threads_chapter       ON chat_threads (chapter_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_messages_thread       ON chat_messages (thread_id, created_at);
CREATE INDEX IF NOT EXISTS idx_xp_created            ON xp_events (created_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- Triggers : updated_at rafraîchi à chaque modification réelle
-- (un UPDATE qui fixe explicitement updated_at n'est pas réécrit).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TRIGGER IF NOT EXISTS trg_subjects_updated_at
AFTER UPDATE ON subjects FOR EACH ROW WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE subjects SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_chapters_updated_at
AFTER UPDATE ON chapters FOR EACH ROW WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE chapters SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_resources_updated_at
AFTER UPDATE ON resources FOR EACH ROW WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE resources SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_settings_updated_at
AFTER UPDATE ON settings FOR EACH ROW WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE settings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE key = NEW.key;
END;

CREATE TRIGGER IF NOT EXISTS trg_chat_threads_updated_at
AFTER UPDATE ON chat_threads FOR EACH ROW WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE chat_threads SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_daily_activity_updated_at
AFTER UPDATE ON daily_activity FOR EACH ROW WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE daily_activity SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE day = NEW.day;
END;

CREATE TRIGGER IF NOT EXISTS trg_reading_progress_updated_at
AFTER UPDATE ON reading_progress FOR EACH ROW WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE reading_progress SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE resource_id = NEW.resource_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_review_items_updated_at
AFTER UPDATE ON review_items FOR EACH ROW WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE review_items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

-- ─────────────────────────────────────────────────────────────────────────────
-- Recherche plein texte (FTS5) sur les ressources
-- Table à contenu externe : l'index ne duplique pas le texte des ressources.
-- `remove_diacritics 2` rend la recherche insensible aux accents (é = e, œ géré
-- par la normalisation côté requête). Les triggers gardent l'index synchronisé
-- à chaque création, modification (titre, texte brut, texte mis en forme) ou
-- suppression, y compris via ON DELETE CASCADE.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE VIRTUAL TABLE IF NOT EXISTS resources_fts USING fts5(
  title,
  content,
  formatted_content,
  content='resources',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS trg_resources_fts_insert
AFTER INSERT ON resources FOR EACH ROW
BEGIN
  INSERT INTO resources_fts(rowid, title, content, formatted_content)
  VALUES (new.id, new.title, new.content, new.formatted_content);
END;

CREATE TRIGGER IF NOT EXISTS trg_resources_fts_delete
AFTER DELETE ON resources FOR EACH ROW
BEGIN
  INSERT INTO resources_fts(resources_fts, rowid, title, content, formatted_content)
  VALUES ('delete', old.id, old.title, old.content, old.formatted_content);
END;

CREATE TRIGGER IF NOT EXISTS trg_resources_fts_update
AFTER UPDATE OF title, content, formatted_content ON resources FOR EACH ROW
BEGIN
  INSERT INTO resources_fts(resources_fts, rowid, title, content, formatted_content)
  VALUES ('delete', old.id, old.title, old.content, old.formatted_content);
  INSERT INTO resources_fts(rowid, title, content, formatted_content)
  VALUES (new.id, new.title, new.content, new.formatted_content);
END;
