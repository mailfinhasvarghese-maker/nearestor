-- Additive driver onboarding records. Existing provider and delivery tables are untouched.
CREATE TABLE IF NOT EXISTS provider_driver_onboarding (
  provider_id INTEGER PRIMARY KEY REFERENCES providers(id) ON DELETE CASCADE,
  service_type TEXT NOT NULL CHECK (service_type IN ('taxi_driver','auto_rickshaw_driver','hire_a_driver')),
  personal_json TEXT NOT NULL DEFAULT '{}',
  vehicle_json TEXT NOT NULL DEFAULT '{}',
  documents_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','under_review','verified','rejected')),
  review_note TEXT,
  submitted_at TEXT,
  verified_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_provider_driver_onboarding_status ON provider_driver_onboarding(status);
