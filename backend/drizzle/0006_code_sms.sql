CREATE TABLE redemption_sms (
 code_id TEXT PRIMARY KEY REFERENCES redemption_codes(id),
 phone_last4 TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('sending','accepted','unknown')),
 request_id TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
