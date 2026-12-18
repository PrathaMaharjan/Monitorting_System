CREATE TABLE login_attempts (
  email_hash text PRIMARY KEY,
  attempts integer NOT NULL CHECK (attempts > 0),
  expires_at timestamptz NOT NULL
);

CREATE INDEX login_attempts_expiry_idx ON login_attempts (expires_at);
