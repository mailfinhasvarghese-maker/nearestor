-- Additive legal consent ledger. Existing application data is preserved.
CREATE TABLE IF NOT EXISTS legal_acceptances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES user_accounts(id) ON DELETE CASCADE,
  policy_key TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  account_role TEXT NOT NULL,
  accepted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ip_address TEXT,
  user_agent TEXT,
  UNIQUE(account_id, policy_key, policy_version)
);
CREATE INDEX IF NOT EXISTS idx_legal_acceptances_account_version
  ON legal_acceptances(account_id, policy_version);
CREATE INDEX IF NOT EXISTS idx_legal_acceptances_policy_version
  ON legal_acceptances(policy_key, policy_version);
