-- migrateSocial checks the column before applying this to SQLite or PostgreSQL.
-- Legacy rows retain NULL. The body always remains readable by older clients.
ALTER TABLE friend_messages ADD COLUMN emote_id TEXT;
