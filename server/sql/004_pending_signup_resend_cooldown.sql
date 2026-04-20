ALTER TABLE pending_signups
ADD COLUMN IF NOT EXISTS otp_last_sent_at TIMESTAMPTZ;

UPDATE pending_signups
SET otp_last_sent_at = COALESCE(otp_last_sent_at, NOW());
