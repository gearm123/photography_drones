-- When the "customer didn't come" card was sent to the photographer (15 minutes after they arrived).
ALTER TABLE bookings ADD COLUMN noshow_prompt_sent_at timestamptz;
