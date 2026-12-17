-- Nearestor additive marketplace foundation (0004).
-- Safe by design: creates new tables only; does not alter, rename, copy or
-- delete existing provider, account, category, booking, review or delivery data.
-- Apply only after 0001-0003 on a non-production D1 database first.

CREATE TABLE IF NOT EXISTS business_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  display_name TEXT NOT NULL,
  legal_name TEXT,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
  owner_account_id INTEGER NOT NULL,
  primary_provider_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('pending', 'active', 'suspended')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (owner_account_id) REFERENCES user_accounts(id),
  FOREIGN KEY (primary_provider_id) REFERENCES providers(id)
);

CREATE INDEX IF NOT EXISTS idx_business_profiles_owner
  ON business_profiles(owner_account_id, status);
CREATE INDEX IF NOT EXISTS idx_business_profiles_primary_provider
  ON business_profiles(primary_provider_id);

-- Each existing provider listing can be associated with one business branch.
-- Provider data remains authoritative for address, phone, category and map point.
CREATE TABLE IF NOT EXISTS business_branches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  provider_id INTEGER NOT NULL UNIQUE,
  branch_name TEXT NOT NULL,
  branch_code TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (business_id) REFERENCES business_profiles(id) ON DELETE CASCADE,
  FOREIGN KEY (provider_id) REFERENCES providers(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_branches_code
  ON business_branches(business_id, branch_code)
  WHERE branch_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_business_branches_business
  ON business_branches(business_id, status);
CREATE INDEX IF NOT EXISTS idx_business_branches_provider
  ON business_branches(provider_id);

-- Additional authorised users can manage a business without sharing credentials.
CREATE TABLE IF NOT EXISTS business_profile_members (
  business_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'manager'
    CHECK (role IN ('owner', 'admin', 'manager', 'viewer')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (business_id, account_id),
  FOREIGN KEY (business_id) REFERENCES business_profiles(id) ON DELETE CASCADE,
  FOREIGN KEY (account_id) REFERENCES user_accounts(id)
);

CREATE INDEX IF NOT EXISTS idx_business_members_account
  ON business_profile_members(account_id, status);

-- Category names/descriptions are stored separately from the admin-managed
-- canonical category record. Existing categories.name/name_ml/name_hi remain
-- untouched and continue to work during a gradual UI/API rollout.
CREATE TABLE IF NOT EXISTS category_translations (
  category_id INTEGER NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('en', 'ml', 'hi')),
  name TEXT NOT NULL,
  description TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (category_id, language),
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
);

-- Search synonyms and alternate spellings resolve to a canonical category.
-- normalized_alias must be lower-case, trimmed by the writer before insert.
CREATE TABLE IF NOT EXISTS category_aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL,
  language TEXT NOT NULL DEFAULT 'en'
    CHECK (language IN ('en', 'ml', 'hi')),
  alias_text TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE,
  UNIQUE (language, normalized_alias)
);

CREATE INDEX IF NOT EXISTS idx_category_aliases_category
  ON category_aliases(category_id, active);
CREATE INDEX IF NOT EXISTS idx_category_aliases_lookup
  ON category_aliases(language, normalized_alias, active);
