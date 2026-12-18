-- Automatic delivery dispatch foundation.
-- Availability is explicitly enabled by the delivery person; location is refreshed only
-- when they opt in or update availability. Old/stale locations are never used.
CREATE TABLE IF NOT EXISTS delivery_person_presence (
  partner_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  available INTEGER NOT NULL DEFAULT 0 CHECK(available IN (0,1)),
  latitude REAL,
  longitude REAL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(partner_id,account_id),
  FOREIGN KEY(partner_id,account_id) REFERENCES delivery_partner_users(partner_id,account_id),
  CHECK(latitude IS NULL OR (latitude BETWEEN -90 AND 90)),
  CHECK(longitude IS NULL OR (longitude BETWEEN -180 AND 180))
);

CREATE TABLE IF NOT EXISTS delivery_person_ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  partner_id INTEGER NOT NULL,
  delivery_person_account_id INTEGER NOT NULL,
  customer_account_id INTEGER NOT NULL,
  request_id INTEGER NOT NULL UNIQUE,
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
  review_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(partner_id,delivery_person_account_id) REFERENCES delivery_partner_users(partner_id,account_id),
  FOREIGN KEY(customer_account_id) REFERENCES user_accounts(id),
  FOREIGN KEY(request_id) REFERENCES delivery_requests(id)
);

CREATE TABLE IF NOT EXISTS delivery_dispatch_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL,
  partner_id INTEGER NOT NULL,
  delivery_person_account_id INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('offered','accepted','declined','expired')),
  offered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  responded_at TEXT,
  UNIQUE(request_id,delivery_person_account_id),
  FOREIGN KEY(request_id) REFERENCES delivery_requests(id),
  FOREIGN KEY(partner_id,delivery_person_account_id) REFERENCES delivery_partner_users(partner_id,account_id)
);

CREATE INDEX IF NOT EXISTS idx_delivery_presence_available ON delivery_person_presence(partner_id,available,updated_at);
CREATE INDEX IF NOT EXISTS idx_delivery_ratings_person ON delivery_person_ratings(partner_id,delivery_person_account_id,rating);
CREATE INDEX IF NOT EXISTS idx_delivery_dispatch_pending ON delivery_dispatch_attempts(partner_id,status,offered_at);

-- Partner-level control. Missing rows default to enabled in the Worker.
CREATE TABLE IF NOT EXISTS delivery_partner_dispatch_settings (
  partner_id INTEGER PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(partner_id) REFERENCES delivery_partners(id)
);
