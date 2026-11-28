import { repairTransaction } from "./repairs.mjs";

// Conversation 0 is the original room-wide conversation. Keeping it as the
// default preserves existing records and callers that do not send an ID.
export function prepareConversations(db) {
  const prepared = () => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_drafts'").get();
  if (prepared()) return;
  repairTransaction(db, () => {
    if (prepared()) return;
    db.exec(`
      CREATE TABLE conversations (
        id INTEGER PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id)
      );
      ALTER TABLE room_messages ADD COLUMN conversation_id INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE investigations ADD COLUMN conversation_id INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE responsibility_cases ADD COLUMN conversation_id INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX conversation_messages ON room_messages(room_id, conversation_id, id);
      CREATE TABLE conversation_drafts (
        room_id TEXT NOT NULL REFERENCES rooms(id),
        conversation_id INTEGER NOT NULL,
        engine TEXT NOT NULL,
        draft TEXT NOT NULL,
        PRIMARY KEY(room_id, conversation_id, engine)
      );
    `);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='dialogue_drafts'").get()) {
      db.exec("INSERT INTO conversation_drafts SELECT room_id, 0, engine, draft FROM dialogue_drafts");
    }
  });
}

export function hasConversation(db, roomId, id) {
  return id === 0 || (Number.isSafeInteger(id) && id > 0 &&
    Boolean(db.prepare("SELECT 1 FROM conversations WHERE id=? AND room_id=?").get(id, roomId)));
}

export function createConversation(db, roomId) {
  return { id: Number(db.prepare("INSERT INTO conversations(room_id) VALUES (?)").run(roomId).lastInsertRowid) };
}

export function listConversations(db, roomId) {
  return db.prepare(`
    WITH room_conversations(id) AS (SELECT 0 UNION ALL SELECT id FROM conversations WHERE room_id=?)
    SELECT id, (SELECT content FROM room_messages
      WHERE room_id=? AND conversation_id=room_conversations.id AND role='user' ORDER BY id LIMIT 1) AS firstMessage
    FROM room_conversations ORDER BY id DESC
  `).all(roomId, roomId).map(({ id, firstMessage }) => ({
    id,
    title: firstMessage === "" ? "图片报修" : firstMessage ? [...firstMessage.replace(/\s+/g, " ")].slice(0, 30).join("") :
      id === 0 ? "默认对话" : "新报修 #" + id,
  }));
}
