import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { db } from "../config/db.js";
import { markUserOffline, markUserOnline } from "../services/presenceService.js";
import { buildMessagePayload } from "../services/messagePayload.js";

function normalizePair(a, b) {
  return a < b ? [a, b] : [b, a];
}

async function ensureDirectChat(userA, userB) {
  const existing = await db.query(
    `SELECT c.id
     FROM chats c
     JOIN chat_members m1 ON m1.chat_id = c.id
     JOIN chat_members m2 ON m2.chat_id = c.id
     WHERE c.type = 'direct' AND m1.user_id = $1 AND m2.user_id = $2
     LIMIT 1`,
    [userA, userB]
  );
  if (existing.rowCount > 0) return existing.rows[0].id;

  const created = await db.query(
    "INSERT INTO chats (type, created_by) VALUES ('direct', $1) RETURNING id",
    [userA]
  );
  const chatId = created.rows[0].id;
  await db.query(
    "INSERT INTO chat_members (chat_id, user_id, role) VALUES ($1, $2, 'member'), ($1, $3, 'member')",
    [chatId, userA, userB]
  );
  return chatId;
}

async function fetchMessageById(messageId) {
  const result = await db.query(
    `SELECT m.id, m.chat_id, m.sender_id, u.username AS sender_username, m.content
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     WHERE m.id = $1
     LIMIT 1`,
    [messageId]
  );
  return result.rows[0] || null;
}

async function isChatMember(chatId, userId) {
  const member = await db.query(
    "SELECT 1 FROM chat_members WHERE chat_id = $1 AND user_id = $2 LIMIT 1",
    [chatId, userId]
  );
  return member.rowCount > 0;
}

async function isBlockedEitherWay(userA, userB) {
  const result = await db.query(
    `SELECT 1
     FROM user_blocks
     WHERE (blocker_id = $1 AND blocked_id = $2)
        OR (blocker_id = $2 AND blocked_id = $1)
     LIMIT 1`,
    [userA, userB]
  );
  return result.rowCount > 0;
}

export function initSocket(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.clientOrigin
    }
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error("Unauthorized"));
    }
    try {
      const payload = jwt.verify(token, env.jwtSecret);
      socket.user = payload;
      return next();
    } catch {
      return next(new Error("Invalid token"));
    }
  });

  io.on("connection", async (socket) => {
    const userId = socket.user.userId;
    socket.join(`user:${userId}`);
    const memberships = await db.query("SELECT chat_id FROM chat_members WHERE user_id = $1", [userId]);
    memberships.rows.forEach((row) => socket.join(`chat:${row.chat_id}`));
    markUserOnline(userId);
    io.emit("presence:online", { userId });

    socket.on("typing:start", ({ chatId }) => {
      socket.broadcast.emit("typing:start", { chatId, userId });
    });

    socket.on("typing:stop", ({ chatId }) => {
      socket.broadcast.emit("typing:stop", { chatId, userId });
    });

    socket.on("direct:message", async ({ toUserId, content, replyToMessageId }, ack) => {
      try {
        if (!toUserId || !content?.trim()) {
          ack?.({ ok: false, message: "Invalid message payload" });
          return;
        }
        const [a, b] = normalizePair(userId, toUserId);
        if (await isBlockedEitherWay(userId, toUserId)) {
          ack?.({ ok: false, message: "Cannot message because one user has blocked the other" });
          return;
        }
        const friends = await db.query(
          "SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2 LIMIT 1",
          [a, b]
        );
        if (friends.rowCount === 0) {
          ack?.({ ok: false, message: "You can chat only with friends" });
          return;
        }

        const chatId = await ensureDirectChat(userId, toUserId);
        let replyToId = null;
        if (replyToMessageId) {
          const replyMsg = await fetchMessageById(replyToMessageId);
          if (!replyMsg || replyMsg.chat_id !== chatId) {
            ack?.({ ok: false, message: "Invalid reply target" });
            return;
          }
          replyToId = replyToMessageId;
        }
        const inserted = await db.query(
          `INSERT INTO messages (chat_id, sender_id, content, message_type, reply_to_message_id)
           VALUES ($1, $2, $3, 'text', $4)
           RETURNING id`,
          [chatId, userId, content.trim(), replyToId]
        );
        const message = await buildMessagePayload(inserted.rows[0].id);
        io.to(`user:${toUserId}`).to(`user:${userId}`).emit("direct:message:new", message);
        ack?.({ ok: true, message });
      } catch (error) {
        ack?.({ ok: false, message: "Failed to send message" });
      }
    });

    socket.on("group:message", async ({ groupId, content, replyToMessageId }, ack) => {
      try {
        if (!groupId || !content?.trim()) {
          ack?.({ ok: false, message: "Invalid message payload" });
          return;
        }
        const member = await isChatMember(groupId, userId);
        if (!member) {
          ack?.({ ok: false, message: "You are not a member of this group" });
          return;
        }

        let replyToId = null;
        if (replyToMessageId) {
          const replyMsg = await fetchMessageById(replyToMessageId);
          if (!replyMsg || replyMsg.chat_id !== groupId) {
            ack?.({ ok: false, message: "Invalid reply target" });
            return;
          }
          replyToId = replyToMessageId;
        }

        const inserted = await db.query(
          `INSERT INTO messages (chat_id, sender_id, content, message_type, reply_to_message_id)
           VALUES ($1, $2, $3, 'text', $4)
           RETURNING id`,
          [groupId, userId, content.trim(), replyToId]
        );
        const message = await buildMessagePayload(inserted.rows[0].id);
        io.to(`chat:${groupId}`).emit("group:message:new", message);
        ack?.({ ok: true, message });
      } catch {
        ack?.({ ok: false, message: "Failed to send group message" });
      }
    });

    socket.on("disconnect", async () => {
      const becameOffline = markUserOffline(userId);
      if (becameOffline) {
        const updateResult = await db.query(
          "UPDATE users SET last_seen_at = NOW() WHERE id = $1 RETURNING last_seen_at",
          [userId]
        );
        io.emit("presence:offline", { userId, lastSeenAt: updateResult.rows[0]?.last_seen_at || null });
      }
    });
  });

  return io;
}
