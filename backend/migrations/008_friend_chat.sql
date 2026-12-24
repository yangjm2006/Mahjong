-- Executed by migrateSocial in social/schema.ts. Each existing friendship gets
-- a new random chat_id there. Removing the relationship ends that conversation.
CREATE TABLE IF NOT EXISTS friend_chats (
  pair_key TEXT PRIMARY KEY REFERENCES friendships(pair_key) ON DELETE CASCADE,
  chat_id TEXT NOT NULL UNIQUE,
  last_seq INTEGER NOT NULL DEFAULT 0,
  low_read INTEGER NOT NULL DEFAULT 0,
  high_read INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS friend_messages (
  chat_id TEXT NOT NULL REFERENCES friend_chats(chat_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  from_low INTEGER NOT NULL CHECK(from_low IN (0,1)),
  body TEXT NOT NULL,
  sent_at BIGINT NOT NULL,
  PRIMARY KEY(chat_id,seq)
);
CREATE INDEX IF NOT EXISTS friend_messages_inbox
  ON friend_messages(chat_id,from_low,seq);
