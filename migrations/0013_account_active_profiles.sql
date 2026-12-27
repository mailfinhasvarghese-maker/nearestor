-- Store the selected workspace per authenticated session.
-- This is additive and does not modify existing account or profile records.
CREATE TABLE IF NOT EXISTS account_active_profiles (
  token_hash TEXT PRIMARY KEY NOT NULL,
  profile_type TEXT NOT NULL CHECK (profile_type IN ('customer','provider','store','delivery_person','delivery_partner','delivery_operations','admin')),
  profile_id INTEGER,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (token_hash) REFERENCES user_sessions(token_hash) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_account_active_profiles_type_id
  ON account_active_profiles(profile_type, profile_id);
