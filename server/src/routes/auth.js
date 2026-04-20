import { Router } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { db } from "../config/db.js";
import { env } from "../config/env.js";
import { sendForgotPasswordOtpEmail, sendVerificationOtpEmail } from "../services/emailService.js";

const router = Router();
const OTP_EXPIRY_MINUTES = 10;
const RESEND_COOLDOWN_SECONDS = 45;

const registerSchema = z.object({
  username: z.string().min(3).max(30),
  email: z.string().email(),
  password: z.string().min(8)
});

function generateOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

async function saveOtp({ userId, purpose, otp }) {
  const otpHash = await bcrypt.hash(otp, 10);
  await db.query("DELETE FROM email_otps WHERE user_id = $1 AND purpose = $2", [userId, purpose]);
  await db.query(
    `INSERT INTO email_otps (user_id, purpose, otp_hash, expires_at)
     VALUES ($1, $2, $3, NOW() + ($4 || ' minutes')::interval)`,
    [userId, purpose, otpHash, OTP_EXPIRY_MINUTES]
  );
}

async function verifyOtp({ userId, purpose, otp }) {
  const otpResult = await db.query(
    `SELECT id, otp_hash, expires_at
     FROM email_otps
     WHERE user_id = $1 AND purpose = $2
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId, purpose]
  );
  if (otpResult.rowCount === 0) return { ok: false, reason: "OTP not found" };

  const otpRow = otpResult.rows[0];
  if (new Date(otpRow.expires_at) < new Date()) {
    return { ok: false, reason: "OTP expired" };
  }

  const isValid = await bcrypt.compare(otp, otpRow.otp_hash);
  if (!isValid) return { ok: false, reason: "Invalid OTP" };

  await db.query("DELETE FROM email_otps WHERE id = $1", [otpRow.id]);
  return { ok: true };
}

router.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input", errors: parsed.error.issues });
  }

  const { username, email, password } = parsed.data;

  const verifiedConflict = await db.query(
    "SELECT id FROM users WHERE (email = $1 OR username = $2) AND is_verified = true LIMIT 1",
    [email, username]
  );
  if (verifiedConflict.rowCount > 0) {
    return res.status(409).json({ message: "Email or username already in use" });
  }

  const pendingExact = await db.query(
    "SELECT id FROM pending_signups WHERE email = $1 AND username = $2 LIMIT 1",
    [email, username]
  );
  if (pendingExact.rowCount > 0) {
    return res.status(409).json({
      message: "Verification pending. Please verify your email or resend OTP.",
      code: "PENDING_VERIFICATION"
    });
  }

  const pendingConflict = await db.query(
    "SELECT id FROM pending_signups WHERE email = $1 OR username = $2 LIMIT 1",
    [email, username]
  );
  if (pendingConflict.rowCount > 0) {
    return res.status(409).json({
      message: "A pending signup already exists with this email or username. Verify it first.",
      code: "PENDING_CONFLICT"
    });
  }

  // Clean up legacy unverified user records from old flow.
  await db.query("DELETE FROM users WHERE (email = $1 OR username = $2) AND is_verified = false", [
    email,
    username
  ]);

  const passwordHash = await bcrypt.hash(password, 12);
  const otp = generateOtp();
  const otpHash = await bcrypt.hash(otp, 10);

  await db.query(
    `INSERT INTO pending_signups (
       username, email, password_hash, otp_hash, otp_expires_at, otp_last_sent_at, updated_at
     )
     VALUES ($1, $2, $3, $4, NOW() + ($5 || ' minutes')::interval, NOW(), NOW())`,
    [username, email, passwordHash, otpHash, OTP_EXPIRY_MINUTES]
  );

  try {
    await sendVerificationOtpEmail({ email, otp });
  } catch (error) {
    await db.query("DELETE FROM pending_signups WHERE email = $1", [email]);
    return res.status(502).json({ message: "Unable to send OTP email. Check SMTP settings and try again." });
  }

  return res.status(201).json({
    message: "Signup initiated. Verify your email with OTP to activate your account.",
    user: { username, email, is_verified: false }
  });
});

router.post("/verify-email", async (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    otp: z.string().length(6)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" });

  const { email, otp } = parsed.data;
  const pendingResult = await db.query(
    "SELECT id, username, email, password_hash, otp_hash, otp_expires_at FROM pending_signups WHERE email = $1 LIMIT 1",
    [email]
  );
  if (pendingResult.rowCount === 0) {
    return res.status(404).json({ message: "No pending signup found for this email" });
  }

  const pending = pendingResult.rows[0];
  if (new Date(pending.otp_expires_at) < new Date()) {
    return res.status(400).json({ message: "OTP expired" });
  }

  const isValidOtp = await bcrypt.compare(otp, pending.otp_hash);
  if (!isValidOtp) {
    return res.status(400).json({ message: "Invalid OTP" });
  }

  const created = await db.query(
    `INSERT INTO users (username, email, password_hash, is_verified)
     VALUES ($1, $2, $3, true)
     ON CONFLICT (email) DO UPDATE
       SET username = EXCLUDED.username,
           password_hash = EXCLUDED.password_hash,
           is_verified = true,
           updated_at = NOW()
     RETURNING id`,
    [pending.username, pending.email, pending.password_hash]
  );

  await db.query("DELETE FROM pending_signups WHERE id = $1", [pending.id]);
  await db.query("DELETE FROM email_otps WHERE user_id = $1 AND purpose = 'email_verification'", [
    created.rows[0].id
  ]);
  return res.json({ message: "Email verified. You can now login." });
});

router.post("/resend-verification-otp", async (req, res) => {
  const schema = z.object({ email: z.string().email() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" });

  const { email } = parsed.data;
  const pendingResult = await db.query(
    "SELECT id, email, otp_last_sent_at FROM pending_signups WHERE email = $1 LIMIT 1",
    [email]
  );

  if (pendingResult.rowCount === 0) {
    return res.status(404).json({ message: "No pending signup found for this email" });
  }

  const lastSentAt = pendingResult.rows[0].otp_last_sent_at
    ? new Date(pendingResult.rows[0].otp_last_sent_at)
    : null;
  if (lastSentAt) {
    const elapsedSec = Math.floor((Date.now() - lastSentAt.getTime()) / 1000);
    if (elapsedSec < RESEND_COOLDOWN_SECONDS) {
      return res.status(429).json({
        message: `Please wait ${RESEND_COOLDOWN_SECONDS - elapsedSec}s before requesting another OTP.`
      });
    }
  }

  const otp = generateOtp();
  const otpHash = await bcrypt.hash(otp, 10);
  await db.query(
    `UPDATE pending_signups
     SET otp_hash = $1,
         otp_expires_at = NOW() + ($2 || ' minutes')::interval,
         otp_last_sent_at = NOW(),
         updated_at = NOW()
     WHERE id = $3`,
    [otpHash, OTP_EXPIRY_MINUTES, pendingResult.rows[0].id]
  );

  try {
    await sendVerificationOtpEmail({ email, otp });
  } catch {
    return res.status(502).json({ message: "Unable to send OTP email. Check SMTP settings and try again." });
  }

  return res.json({ message: "Verification OTP resent" });
});

router.post("/login", async (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(8)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input" });
  }

  const { email, password } = parsed.data;
  const userResult = await db.query(
    "SELECT id, username, email, password_hash, is_verified FROM users WHERE email = $1 LIMIT 1",
    [email]
  );

  if (userResult.rowCount === 0) {
    return res.status(401).json({ message: "Invalid credentials" });
  }

  const user = userResult.rows[0];
  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    return res.status(401).json({ message: "Invalid credentials" });
  }

  if (!user.is_verified) {
    return res.status(403).json({ message: "Email verification required" });
  }

  const token = jwt.sign({ userId: user.id, username: user.username }, env.jwtSecret, {
    expiresIn: "7d"
  });

  return res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      email: user.email
    }
  });
});

router.post("/forgot-password/request-otp", async (req, res) => {
  const schema = z.object({ email: z.string().email() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" });

  const { email } = parsed.data;
  const userResult = await db.query("SELECT id FROM users WHERE email = $1 LIMIT 1", [email]);

  // Prevent account enumeration.
  if (userResult.rowCount > 0) {
    const otp = generateOtp();
    await saveOtp({ userId: userResult.rows[0].id, purpose: "forgot_password", otp });
    try {
      await sendForgotPasswordOtpEmail({ email, otp });
    } catch {
      return res
        .status(502)
        .json({ message: "Unable to send OTP email right now. Please try again shortly." });
    }
  }

  return res.json({ message: "If your email exists, an OTP has been sent." });
});

router.post("/forgot-password/reset", async (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    otp: z.string().length(6),
    newPassword: z.string().min(8)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" });

  const { email, otp, newPassword } = parsed.data;
  const userResult = await db.query("SELECT id FROM users WHERE email = $1 LIMIT 1", [email]);
  if (userResult.rowCount === 0) {
    return res.status(400).json({ message: "Invalid OTP or email" });
  }

  const userId = userResult.rows[0].id;
  const result = await verifyOtp({ userId, purpose: "forgot_password", otp });
  if (!result.ok) {
    return res.status(400).json({ message: result.reason });
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await db.query("UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2", [
    passwordHash,
    userId
  ]);

  return res.json({ message: "Password reset successful. You can login now." });
});

export default router;
