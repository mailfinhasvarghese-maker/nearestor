-- Unified account-to-provider profile links.
-- Backfill existing one-provider-per-account relationships without changing legacy columns.
CREATE TABLE IF NOT EXISTS account_provider_profiles (
  account_id INTEGER NOT NULL,
  provider_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, provider_id),
  FOREIGN KEY (account_id) REFERENCES user_accounts(id) ON DELETE CASCADE,
  FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_account_provider_profiles_provider
  ON account_provider_profiles(provider_id);
INSERT OR IGNORE INTO account_provider_profiles (account_id, provider_id)
SELECT id, provider_id
FROM user_accounts
WHERE provider_id IS NOT NULL;
