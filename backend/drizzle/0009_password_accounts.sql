-- Password accounts are an alternative login method. They deliberately do not
-- collect a phone number; legacy SMS users remain supported by their existing
-- rows in users.
ALTER TABLE users ADD COLUMN login_name TEXT;
ALTER TABLE users ADD COLUMN password_salt TEXT;
ALTER TABLE users ADD COLUMN password_hash TEXT;
CREATE UNIQUE INDEX users_login_name_unique ON users(login_name) WHERE login_name IS NOT NULL;

CREATE TABLE password_login_limits (
  login_name TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  locked_until TEXT,
  updated_at TEXT NOT NULL
);
