ALTER TABLE sms_challenges ADD COLUMN requester_hash TEXT;
ALTER TABLE sms_challenges ADD COLUMN provider_request_id TEXT;
CREATE INDEX sms_challenges_phone_created_idx ON sms_challenges(phone, created_at);

CREATE TABLE sms_rate_limits (
  scope_key TEXT PRIMARY KEY,
  next_allowed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
