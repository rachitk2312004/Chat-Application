import { Router } from "express";
import { db } from "../config/db.js";
import { requireAuth } from "../middleware/auth.js";
import { isUserOnline } from "../services/presenceService.js";

const router = Router();

router.get("/me", requireAuth, async (req, res) => {
  const userResult = await db.query(
    "SELECT id, username, email, bio, profile_picture_url, last_seen_at FROM users WHERE id = $1",
    [req.user.userId]
  );
  if (userResult.rowCount === 0) {
    return res.status(404).json({ message: "User not found" });
  }
  return res.json(userResult.rows[0]);
});

router.get("/search", requireAuth, async (req, res) => {
  const q = String(req.query.q || "").trim();
  if (!q) {
    return res.json([]);
  }

  const result = await db.query(
    `SELECT id, username, profile_picture_url
     FROM users
     WHERE username ILIKE $1 AND id <> $2
     ORDER BY username ASC
     LIMIT 20`,
    [`%${q}%`, req.user.userId]
  );

  return res.json(result.rows);
});

router.get("/:userId/status", requireAuth, async (req, res) => {
  const { userId } = req.params;
  const result = await db.query("SELECT id, last_seen_at FROM users WHERE id = $1 LIMIT 1", [userId]);
  if (result.rowCount === 0) {
    return res.status(404).json({ message: "User not found" });
  }

  return res.json({
    userId,
    online: isUserOnline(userId),
    lastSeenAt: result.rows[0].last_seen_at
  });
});

export default router;
