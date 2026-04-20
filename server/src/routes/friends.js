import { Router } from "express";
import { z } from "zod";
import { db } from "../config/db.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();
router.use(requireAuth);

function normalizePair(a, b) {
  return a < b ? [a, b] : [b, a];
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

router.post("/request", async (req, res) => {
  try {
    const schema = z.object({ receiverId: z.string().uuid() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid input" });

    const senderId = req.user.userId;
    const { receiverId } = parsed.data;
    if (senderId === receiverId) return res.status(400).json({ message: "Cannot friend yourself" });

    const receiverUser = await db.query(
      "SELECT id, is_verified FROM users WHERE id = $1 LIMIT 1",
      [receiverId]
    );
    if (receiverUser.rowCount === 0 || !receiverUser.rows[0].is_verified) {
      return res.status(404).json({ message: "User not found" });
    }

    const [a, b] = normalizePair(senderId, receiverId);
    const blocked = await isBlockedEitherWay(senderId, receiverId);
    if (blocked) {
      return res.status(403).json({ message: "Cannot send request because one user has blocked the other" });
    }

    const alreadyFriends = await db.query(
      "SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2 LIMIT 1",
      [a, b]
    );
    if (alreadyFriends.rowCount > 0) {
      return res.status(400).json({ message: "Already friends" });
    }

    const reversePending = await db.query(
      `SELECT id
       FROM friend_requests
       WHERE sender_id = $1 AND receiver_id = $2 AND status = 'pending'
       LIMIT 1`,
      [receiverId, senderId]
    );
    if (reversePending.rowCount > 0) {
      await db.query("UPDATE friend_requests SET status = 'accepted', updated_at = NOW() WHERE id = $1", [
        reversePending.rows[0].id
      ]);
      await db.query(
        "INSERT INTO friendships (user_a, user_b) VALUES ($1, $2) ON CONFLICT (user_a, user_b) DO NOTHING",
        [a, b]
      );
      return res.json({ message: "You are now friends" });
    }

    await db.query(
      `INSERT INTO friend_requests (sender_id, receiver_id, status, updated_at)
       VALUES ($1, $2, 'pending', NOW())
       ON CONFLICT (sender_id, receiver_id) DO UPDATE
       SET status = 'pending', updated_at = NOW()`,
      [senderId, receiverId]
    );

    return res.json({ message: "Friend request sent" });
  } catch (error) {
    return res.status(500).json({ message: "Unable to send friend request right now" });
  }
});

router.get("/requests", async (req, res) => {
  const userId = req.user.userId;
  const result = await db.query(
    `SELECT fr.id, fr.sender_id, u.username AS sender_username, fr.created_at
     FROM friend_requests fr
     JOIN users u ON u.id = fr.sender_id
     WHERE fr.receiver_id = $1 AND fr.status = 'pending'
     ORDER BY fr.created_at DESC`,
    [userId]
  );
  return res.json(result.rows);
});

router.get("/requests/sent", async (req, res) => {
  const userId = req.user.userId;
  const result = await db.query(
    `SELECT fr.id, fr.receiver_id, u.username AS receiver_username, fr.status, fr.updated_at
     FROM friend_requests fr
     JOIN users u ON u.id = fr.receiver_id
     WHERE fr.sender_id = $1
     ORDER BY fr.updated_at DESC`,
    [userId]
  );
  return res.json(result.rows);
});

router.post("/requests/:requestId/accept", async (req, res) => {
  const { requestId } = req.params;
  const userId = req.user.userId;
  const requestResult = await db.query(
    "SELECT sender_id, receiver_id, status FROM friend_requests WHERE id = $1 LIMIT 1",
    [requestId]
  );
  if (requestResult.rowCount === 0) return res.status(404).json({ message: "Request not found" });

  const request = requestResult.rows[0];
  if (request.receiver_id !== userId) return res.status(403).json({ message: "Not allowed" });
  if (request.status !== "pending") return res.status(400).json({ message: "Request already processed" });

  const [a, b] = normalizePair(request.sender_id, request.receiver_id);
  await db.query("UPDATE friend_requests SET status = 'accepted', updated_at = NOW() WHERE id = $1", [
    requestId
  ]);
  await db.query(
    "INSERT INTO friendships (user_a, user_b) VALUES ($1, $2) ON CONFLICT (user_a, user_b) DO NOTHING",
    [a, b]
  );

  return res.json({ message: "Friend request accepted" });
});

router.get("/list", async (req, res) => {
  const userId = req.user.userId;
  const result = await db.query(
    `SELECT u.id, u.username, u.profile_picture_url
     FROM friendships f
     JOIN users u ON u.id = CASE WHEN f.user_a = $1 THEN f.user_b ELSE f.user_a END
     WHERE f.user_a = $1 OR f.user_b = $1
     ORDER BY u.username ASC`,
    [userId]
  );
  return res.json(result.rows);
});

router.get("/block-status/:userId", async (req, res) => {
  const requesterId = req.user.userId;
  const targetId = req.params.userId;
  const rows = await db.query(
    `SELECT blocker_id, blocked_id
     FROM user_blocks
     WHERE (blocker_id = $1 AND blocked_id = $2)
        OR (blocker_id = $2 AND blocked_id = $1)`,
    [requesterId, targetId]
  );
  const blockedByMe = rows.rows.some(
    (row) => row.blocker_id === requesterId && row.blocked_id === targetId
  );
  const blockedMe = rows.rows.some(
    (row) => row.blocker_id === targetId && row.blocked_id === requesterId
  );
  return res.json({ blockedByMe, blockedMe });
});

router.post("/block/:userId", async (req, res) => {
  const blockerId = req.user.userId;
  const blockedId = req.params.userId;
  if (blockerId === blockedId) return res.status(400).json({ message: "Cannot block yourself" });

  await db.query(
    "INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT (blocker_id, blocked_id) DO NOTHING",
    [blockerId, blockedId]
  );

  const [a, b] = normalizePair(blockerId, blockedId);
  await db.query("DELETE FROM friendships WHERE user_a = $1 AND user_b = $2", [a, b]);
  await db.query(
    `DELETE FROM friend_requests
     WHERE (sender_id = $1 AND receiver_id = $2)
        OR (sender_id = $2 AND receiver_id = $1)`,
    [blockerId, blockedId]
  );

  return res.json({ message: "User blocked" });
});

router.delete("/block/:userId", async (req, res) => {
  const blockerId = req.user.userId;
  const blockedId = req.params.userId;
  await db.query("DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2", [
    blockerId,
    blockedId
  ]);
  return res.json({ message: "User unblocked" });
});

export default router;
