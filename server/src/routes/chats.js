import { Router } from "express";
import { z } from "zod";
import { db } from "../config/db.js";
import { requireAuth } from "../middleware/auth.js";
import { fetchChatMessages } from "../services/messagePayload.js";

const router = Router();
router.use(requireAuth);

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

async function isChatMember(chatId, userId) {
  const member = await db.query(
    "SELECT 1 FROM chat_members WHERE chat_id = $1 AND user_id = $2 LIMIT 1",
    [chatId, userId]
  );
  return member.rowCount > 0;
}

async function getFriendIdSet(userId) {
  const result = await db.query(
    `SELECT CASE WHEN f.user_a = $1 THEN f.user_b ELSE f.user_a END AS friend_id
     FROM friendships f
     WHERE f.user_a = $1 OR f.user_b = $1`,
    [userId]
  );
  return new Set(result.rows.map((row) => row.friend_id));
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

router.get("/direct/:otherUserId/messages", async (req, res) => {
  const userId = req.user.userId;
  const otherUserId = req.params.otherUserId;
  const [a, b] = normalizePair(userId, otherUserId);

  const friends = await db.query(
    "SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2 LIMIT 1",
    [a, b]
  );
  if (friends.rowCount === 0) return res.status(403).json({ message: "You can chat only with friends" });
  if (await isBlockedEitherWay(userId, otherUserId)) {
    return res.status(403).json({ message: "Chat unavailable because one user has blocked the other" });
  }

  const chatId = await ensureDirectChat(userId, otherUserId);
  const before = req.query.before;
  if (before !== undefined && before !== "" && !z.string().uuid().safeParse(before).success) {
    return res.status(400).json({ message: "Invalid before cursor" });
  }
  const { messages, hasMore } = await fetchChatMessages(chatId, userId, {
    beforeMessageId: before || null,
    limit: req.query.limit
  });
  return res.json({ chatId, messages, hasMore });
});

router.post("/groups", async (req, res) => {
  const schema = z.object({
    name: z.string().min(2).max(120),
    memberIds: z.array(z.string().uuid()).max(50).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" });

  const userId = req.user.userId;
  const requestedMembers = Array.from(new Set(parsed.data.memberIds || []));
  const friendIds = await getFriendIdSet(userId);
  const allowedMembers = requestedMembers.filter((id) => friendIds.has(id));
  const uniqueMembers = Array.from(new Set([...allowedMembers, userId]));

  const created = await db.query(
    "INSERT INTO chats (type, name, created_by) VALUES ('group', $1, $2) RETURNING id, name, created_at",
    [parsed.data.name, userId]
  );
  const chatId = created.rows[0].id;

  for (const memberId of uniqueMembers) {
    await db.query(
      "INSERT INTO chat_members (chat_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (chat_id, user_id) DO NOTHING",
      [chatId, memberId, memberId === userId ? "admin" : "member"]
    );
  }

  return res.status(201).json({
    chat: created.rows[0],
    addedMembersCount: Math.max(0, uniqueMembers.length - 1)
  });
});

router.get("/groups", async (req, res) => {
  const userId = req.user.userId;
  const groups = await db.query(
    `SELECT c.id, c.name, c.created_at, cm.role AS my_role, COUNT(cm2.user_id)::int AS member_count
     FROM chats c
     JOIN chat_members cm ON cm.chat_id = c.id
     JOIN chat_members cm2 ON cm2.chat_id = c.id
     WHERE c.type = 'group' AND cm.user_id = $1
     GROUP BY c.id, c.name, c.created_at, cm.role
     ORDER BY c.created_at DESC`,
    [userId]
  );
  return res.json(groups.rows);
});

router.get("/groups/:groupId/messages", async (req, res) => {
  const userId = req.user.userId;
  const { groupId } = req.params;
  const member = await isChatMember(groupId, userId);
  if (!member) return res.status(403).json({ message: "Not a member of this group" });

  const before = req.query.before;
  if (before !== undefined && before !== "" && !z.string().uuid().safeParse(before).success) {
    return res.status(400).json({ message: "Invalid before cursor" });
  }
  const { messages, hasMore } = await fetchChatMessages(groupId, userId, {
    beforeMessageId: before || null,
    limit: req.query.limit
  });
  return res.json({ chatId: groupId, messages, hasMore });
});

router.get("/groups/:groupId/members", async (req, res) => {
  const userId = req.user.userId;
  const { groupId } = req.params;
  const member = await isChatMember(groupId, userId);
  if (!member) return res.status(403).json({ message: "Not a member of this group" });

  const result = await db.query(
    `SELECT cm.user_id, u.username, cm.role
     FROM chat_members cm
     JOIN users u ON u.id = cm.user_id
     WHERE cm.chat_id = $1
     ORDER BY cm.role DESC, u.username ASC`,
    [groupId]
  );
  return res.json(result.rows);
});

router.post("/groups/:groupId/members", async (req, res) => {
  const schema = z.object({ memberIds: z.array(z.string().uuid()).min(1).max(50) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" });

  const { groupId } = req.params;
  const userId = req.user.userId;

  const group = await db.query("SELECT id, type FROM chats WHERE id = $1 LIMIT 1", [groupId]);
  if (group.rowCount === 0 || group.rows[0].type !== "group") {
    return res.status(404).json({ message: "Group not found" });
  }

  const actorMembership = await db.query(
    "SELECT role FROM chat_members WHERE chat_id = $1 AND user_id = $2 LIMIT 1",
    [groupId, userId]
  );
  if (actorMembership.rowCount === 0) return res.status(403).json({ message: "Not a group member" });
  if (actorMembership.rows[0].role !== "admin") {
    return res.status(403).json({ message: "Only group admin can add members" });
  }

  const friendIds = await getFriendIdSet(userId);
  const deduped = Array.from(new Set(parsed.data.memberIds)).filter((id) => id !== userId);
  const allowed = deduped.filter((id) => friendIds.has(id));

  let addedCount = 0;
  for (const memberId of allowed) {
    const inserted = await db.query(
      "INSERT INTO chat_members (chat_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT (chat_id, user_id) DO NOTHING RETURNING user_id",
      [groupId, memberId]
    );
    if (inserted.rowCount > 0) addedCount += 1;
  }

  return res.json({
    message: `Added ${addedCount} friend(s) to group`,
    addedCount
  });
});

router.delete("/groups/:groupId/members/:memberId", async (req, res) => {
  const { groupId, memberId } = req.params;
  const userId = req.user.userId;

  const group = await db.query("SELECT id, type FROM chats WHERE id = $1 LIMIT 1", [groupId]);
  if (group.rowCount === 0 || group.rows[0].type !== "group") {
    return res.status(404).json({ message: "Group not found" });
  }

  const actorMembership = await db.query(
    "SELECT role FROM chat_members WHERE chat_id = $1 AND user_id = $2 LIMIT 1",
    [groupId, userId]
  );
  if (actorMembership.rowCount === 0) return res.status(403).json({ message: "Not a group member" });
  if (actorMembership.rows[0].role !== "admin") {
    return res.status(403).json({ message: "Only group admin can remove members" });
  }
  if (memberId === userId) {
    return res.status(400).json({ message: "Admin cannot remove self" });
  }

  await db.query("DELETE FROM chat_members WHERE chat_id = $1 AND user_id = $2", [groupId, memberId]);
  return res.json({ message: "Member removed" });
});

router.post("/groups/:groupId/admins/:memberId", async (req, res) => {
  const { groupId, memberId } = req.params;
  const userId = req.user.userId;

  const group = await db.query("SELECT id, type FROM chats WHERE id = $1 LIMIT 1", [groupId]);
  if (group.rowCount === 0 || group.rows[0].type !== "group") {
    return res.status(404).json({ message: "Group not found" });
  }

  const actorMembership = await db.query(
    "SELECT role FROM chat_members WHERE chat_id = $1 AND user_id = $2 LIMIT 1",
    [groupId, userId]
  );
  if (actorMembership.rowCount === 0) return res.status(403).json({ message: "Not a group member" });
  if (actorMembership.rows[0].role !== "admin") {
    return res.status(403).json({ message: "Only group admin can promote admins" });
  }

  const target = await db.query(
    "SELECT role FROM chat_members WHERE chat_id = $1 AND user_id = $2 LIMIT 1",
    [groupId, memberId]
  );
  if (target.rowCount === 0) return res.status(404).json({ message: "Member not found in group" });
  if (target.rows[0].role === "admin") return res.status(400).json({ message: "Already an admin" });

  await db.query("UPDATE chat_members SET role = 'admin' WHERE chat_id = $1 AND user_id = $2", [
    groupId,
    memberId
  ]);
  return res.json({ message: "Member promoted to admin" });
});

router.delete("/groups/:groupId", async (req, res) => {
  const { groupId } = req.params;
  const userId = req.user.userId;

  const group = await db.query("SELECT id, type FROM chats WHERE id = $1 LIMIT 1", [groupId]);
  if (group.rowCount === 0 || group.rows[0].type !== "group") {
    return res.status(404).json({ message: "Group not found" });
  }

  const membership = await db.query(
    "SELECT role FROM chat_members WHERE chat_id = $1 AND user_id = $2 LIMIT 1",
    [groupId, userId]
  );
  if (membership.rowCount === 0) return res.status(403).json({ message: "Not a group member" });
  if (membership.rows[0].role !== "admin") {
    return res.status(403).json({ message: "Only group admin can delete group" });
  }

  await db.query("DELETE FROM chats WHERE id = $1", [groupId]);
  return res.json({ message: "Group deleted for all members" });
});

export default router;
