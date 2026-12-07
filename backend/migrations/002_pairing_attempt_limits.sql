-- Limit guessing attempts against short pairing codes.
ALTER TABLE pairing_requests
  ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0;

ALTER TABLE pairing_requests
  DROP CONSTRAINT IF EXISTS pairing_requests_failed_attempts_check;

ALTER TABLE pairing_requests
  ADD CONSTRAINT pairing_requests_failed_attempts_check
  CHECK (failed_attempts BETWEEN 0 AND 5);
