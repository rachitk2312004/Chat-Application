import { db } from "../config/db.js";

const messageSelect = `
  m.id,
  m.chat_id,
  m.sender_id,
  u.username AS sender_username,
  CASE WHEN m.deleted_for_everyone_at IS NOT NULL THEN '' ELSE m.content END AS content,
  (m.deleted_for_everyone_at IS NOT NULL) AS deleted_for_everyone,
  m.reply_to_message_id,
  CASE WHEN rm.deleted_for_everyone_at IS NOT NULL THEN NULL ELSE rm.content END AS reply_to_content,
  ru.username AS reply_to_sender_username,
  m.created_at,
  m.edited_at
`;

export async function buildMessagePayload(messageId) {
  const result = await db.query(
    `SELECT ${messageSelect}
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     LEFT JOIN messages rm ON rm.id = m.reply_to_message_id
     LEFT JOIN users ru ON ru.id = rm.sender_id
     WHERE m.id = $1
     LIMIT 1`,
    [messageId]
  );
  return result.rows[0] || null;
}

const DEFAULT_PAGE = 50;
const MAX_PAGE = 100;

/**
 * Latest page first (no `beforeMessageId`), or older messages before a cursor (scroll-up).
 * Returns rows in chronological order (oldest first in the page).
 */
export async function fetchChatMessages(chatId, viewerUserId, options = {}) {
  const limit = Math.min(
    Math.max(Number.parseInt(String(options.limit ?? DEFAULT_PAGE), 10) || DEFAULT_PAGE, 1),
    MAX_PAGE
  );
  const beforeMessageId = options.beforeMessageId || null;

  const baseFrom = `
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     LEFT JOIN messages rm ON rm.id = m.reply_to_message_id
     LEFT JOIN users ru ON ru.id = rm.sender_id
     WHERE m.chat_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM message_hidden_for_user h
         WHERE h.message_id = m.id AND h.user_id = $2
       )`;

  let sql;
  let params;

  if (beforeMessageId) {
    sql = `
     SELECT ${messageSelect}
     ${baseFrom}
       AND (m.created_at, m.id) < (
         SELECT mm.created_at, mm.id FROM messages mm WHERE mm.id = $3::uuid
       )
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT $4`;
    params = [chatId, viewerUserId, beforeMessageId, limit + 1];
  } else {
    sql = `
     SELECT ${messageSelect}
     ${baseFrom}
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT $3`;
    params = [chatId, viewerUserId, limit + 1];
  }

  const result = await db.query(sql, params);
  const rows = result.rows;
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  page.reverse();
  return { messages: page, hasMore };
}
