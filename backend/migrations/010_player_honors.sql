-- Mirrored in HONOR_SCHEMA for SQLite and PostgreSQL.
CREATE TABLE IF NOT EXISTS player_honors (user_id TEXT PRIMARY KEY,book TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS honor_settlements (match_id TEXT PRIMARY KEY);
CREATE INDEX IF NOT EXISTS history_honor_order ON history_summaries(status,finished_at,match_id);
