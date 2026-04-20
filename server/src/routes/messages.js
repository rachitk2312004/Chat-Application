import { Router } from "express";
import { z } from "zod";
import { db } from "../config/db.js";
import { requireAuth } from "../middleware/auth.js";
import { buildMessagePayload } from "../services/messagePayload.js";

export function createMessagesRouter(io) {
  const router = Router();
  router.use(requireAuth);

  async function getMessageForActor(messageId, userId) {
    const r = await db.query(
      `SELECT m.id, m.chat_id, m.sender_id, m.deleted_for_everyone_at
       FROM messages m
       JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = $2
       WHERE m.id = $1`,
      [messageId, userId]
    );
    return r.rows[0] || null;
  }

  function emitToChat(chatId, event, payload) {
    io.to(`chat:${chatId}`).emit(event, payload);
  }

  router.patch("/:messageId", async (req, res) => {
    const schema = z.object({ content: z.string().min(1).max(4000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid content" });

    const userId = req.user.userId;
    const msg = await getMessageForActor(req.params.messageId, userId);
    if (!msg) return res.status(404).json({ message: "Message not found" });
    if (msg.sender_id !== userId) {
      return res.status(403).json({ message: "You can only edit your own messages" });
    }
    if (msg.deleted_for_everyone_at) {
      return res.status(400).json({ message: "Cannot edit a deleted message" });
    }

    await db.query(`UPDATE messages SET content = $1, edited_at = NOW() WHERE id = $2`, [
      parsed.data.content.trim(),
      req.params.messageId
    ]);
    const payload = await buildMessagePayload(req.params.messageId);
    emitToChat(msg.chat_id, "message:updated", { message: payload });
    return res.json({ message: payload });
  });

  router.delete("/:messageId", async (req, res) => {
    const scope = req.query.scope === "everyone" ? "everyone" : "me";
    const userId = req.user.userId;
    const msg = await getMessageForActor(req.params.messageId, userId);
    if (!msg) return res.status(404).json({ message: "Message not found" });

    if (scope === "me") {
      await db.query(
        `INSERT INTO message_hidden_for_user (message_id, user_id)
         VALUES ($1, $2)
         ON CONFLICT (message_id, user_id) DO NOTHING`,
        [req.params.messageId, userId]
      );
      io.to(`user:${userId}`).emit("message:hidden_for_me", {
        chatId: msg.chat_id,
        messageId: msg.id
      });
      return res.json({ ok: true });
    }

    if (msg.sender_id !== userId) {
      return res.status(403).json({ message: "You can delete for everyone only for your own messages" });
    }
    if (msg.deleted_for_everyone_at) {
      return res.status(400).json({ message: "Message already deleted for everyone" });
    }

    await db.query(
      `UPDATE messages SET deleted_for_everyone_at = NOW(), content = '' WHERE id = $1`,
      [req.params.messageId]
    );
    const payload = await buildMessagePayload(req.params.messageId);
    emitToChat(msg.chat_id, "message:deleted_for_everyone", { message: payload });
    return res.json({ message: payload });
  });

  return router;
}
