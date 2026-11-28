export const maxChatImages = 3;
export const maxChatImageBytes = 3 * 1024 * 1024;

const signature = {
  "image/png": (bytes) => bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
  "image/jpeg": (bytes) => bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")),
  "image/webp": (bytes) => bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP",
};

export function prepareChatImages(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_images (
      id INTEGER PRIMARY KEY,
      message_id INTEGER NOT NULL REFERENCES room_messages(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      bytes BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_images_message ON chat_images(message_id, id);
  `);
}

export function validateChatImages(value = []) {
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
  if (!Array.isArray(value) || value.length > maxChatImages) fail("每条消息最多上传 3 张图片。");
  return value.map((item) => {
    if (!item || typeof item.mimeType !== "string" || !Object.hasOwn(signature, item.mimeType) || typeof item.data !== "string") {
      fail("请选择 JPEG、PNG 或 WebP 图片。");
    }
    if (item.data.length > 4 * Math.ceil(maxChatImageBytes / 3)) fail("每张图片不能超过 3 MB。", 413);
    const bytes = Buffer.from(item.data, "base64");
    if (bytes.length > maxChatImageBytes) fail("每张图片不能超过 3 MB。", 413);
    if (bytes.length < 12 || bytes.toString("base64") !== item.data || !signature[item.mimeType](bytes)) {
      fail("图片格式无效，请重新选择原图。");
    }
    const basename = typeof item.name === "string" ? item.name.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, "") : "";
    return { name: [...(basename.trim() || "现场图片")].slice(0, 120).join(""), mimeType: item.mimeType, bytes };
  });
}

export function saveChatImages(db, messageId, images) {
  if (!images.length) return;
  const insert = db.prepare("INSERT INTO chat_images(message_id,name,mime_type,bytes) VALUES(?,?,?,?)");
  for (const { name, mimeType, bytes } of images) insert.run(messageId, name, mimeType, bytes);
}

export function chatImagesByMessage(db, roomId, conversationId, fromId = 0, beforeId = null) {
  const images = new Map();
  const rows = db.prepare(`
    SELECT i.id, i.name, i.mime_type AS mimeType, i.message_id AS messageId
    FROM room_messages m JOIN chat_images i ON i.message_id=m.id
    WHERE m.room_id=? AND m.conversation_id=? AND m.id>=? AND (? IS NULL OR m.id<?)
    ORDER BY i.id
  `).all(roomId, conversationId, fromId, beforeId, beforeId);
  for (const { messageId, ...image } of rows) {
    if (!images.has(messageId)) images.set(messageId, []);
    images.get(messageId).push(image);
  }
  return images;
}

export function getChatImage(db, roomId, conversationId, imageId) {
  if (!roomId || !Number.isSafeInteger(conversationId) || !Number.isSafeInteger(imageId)) return null;
  return db.prepare(`
    SELECT i.name, i.mime_type AS mimeType, i.bytes
    FROM chat_images i JOIN room_messages m ON m.id=i.message_id
    WHERE i.id=? AND m.room_id=? AND m.conversation_id=?
  `).get(imageId, roomId, conversationId);
}

export function piImage({ mimeType, bytes }) {
  return { type: "image", mimeType, data: Buffer.from(bytes).toString("base64") };
}
