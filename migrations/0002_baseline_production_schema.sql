-- Nearestor D1 baseline: the production schema of `kerala-marketplace-db`,
-- exported schema-only (no data) on 2026-12-16.
--
-- Every statement uses IF NOT EXISTS, so applying this to the production
-- database is a no-op. Its purpose is to let a FRESH database (for example
-- nearestor-test-db or a preview database) be created with exactly the same
-- tables, constraints and indexes as production BEFORE the Worker's legacy
-- ensureSchema() bootstrap runs. The bootstrap's own CREATE TABLE statements
-- omit several production constraints (see docs/SCHEMA_REVIEW.md), so a
-- database built only by the bootstrap does not behave like production.
--
-- Apply to a fresh non-production database first, before its first request.
-- No production migration is authorized or performed by this file.

-- ---------------------------------------------------------------------------
-- Active tables: accounts and sessions
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS user_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('customer','provider')), provider_id INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, language TEXT NOT NULL DEFAULT 'en');

CREATE TABLE IF NOT EXISTS user_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(account_id) REFERENCES user_accounts(id));

CREATE TABLE IF NOT EXISTS auth_identities (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL, provider TEXT NOT NULL CHECK(provider IN ('google','apple')), provider_subject TEXT NOT NULL, email TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(provider,provider_subject), FOREIGN KEY(account_id) REFERENCES user_accounts(id));

CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS job_roles (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, description TEXT, permissions_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);

CREATE TABLE IF NOT EXISTS staff_access (account_id INTEGER PRIMARY KEY, job_role_id INTEGER, is_main_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(account_id) REFERENCES user_accounts(id), FOREIGN KEY(job_role_id) REFERENCES job_roles(id));

-- ---------------------------------------------------------------------------
-- Active tables: marketplace
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  description TEXT,
  icon TEXT DEFAULT '🧰',
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 100,
  name_ml TEXT,
  parent_id INTEGER,
  name_hi TEXT
);

CREATE TABLE IF NOT EXISTS providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  district TEXT NOT NULL,
  town TEXT,
  address TEXT,
  description TEXT,
  years_experience INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'suspended', 'rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  category_id INTEGER REFERENCES categories(id),
  latitude REAL,
  longitude REAL,
  subcategory_id INTEGER,
  is_available INTEGER NOT NULL DEFAULT 0,
  available_until TEXT
);

CREATE TABLE IF NOT EXISTS provider_images (id INTEGER PRIMARY KEY AUTOINCREMENT, provider_id INTEGER NOT NULL, object_key TEXT NOT NULL UNIQUE, content_type TEXT NOT NULL DEFAULT 'image/jpeg', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(provider_id) REFERENCES providers(id));

CREATE TABLE IF NOT EXISTS provider_availability_activations (id INTEGER PRIMARY KEY AUTOINCREMENT, provider_id INTEGER NOT NULL, standard_fee_inr INTEGER NOT NULL DEFAULT 5, promotional_discount_inr INTEGER NOT NULL DEFAULT 5, amount_paid_inr INTEGER NOT NULL DEFAULT 0, promotion_code TEXT NOT NULL DEFAULT 'LAUNCH_PROMO', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(provider_id) REFERENCES providers(id));

CREATE TABLE IF NOT EXISTS booking_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  service_date TEXT,
  service_location TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'completed', 'cancelled')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  customer_account_id INTEGER,
  provider_response_at TEXT,
  completed_at TEXT,
  provider_quote REAL,
  provider_quote_note TEXT,
  customer_counter_offer REAL,
  customer_counter_note TEXT,
  FOREIGN KEY (provider_id) REFERENCES providers(id)
);

CREATE TABLE IF NOT EXISTS customer_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, provider_id INTEGER NOT NULL, reviewer_name TEXT NOT NULL, rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5), review_text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, booking_request_id INTEGER, customer_account_id INTEGER, provider_reply TEXT, FOREIGN KEY (provider_id) REFERENCES providers(id));

CREATE TABLE IF NOT EXISTS service_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_account_id INTEGER NOT NULL, customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL, category_id INTEGER, service_location TEXT NOT NULL, service_date TEXT, details TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', selected_provider_id INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, subcategory_id INTEGER, FOREIGN KEY(customer_account_id) REFERENCES user_accounts(id));

CREATE TABLE IF NOT EXISTS service_request_recipients (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER NOT NULL, provider_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', quote REAL, quote_note TEXT, response_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(request_id,provider_id), FOREIGN KEY(request_id) REFERENCES service_requests(id), FOREIGN KEY(provider_id) REFERENCES providers(id));

-- ---------------------------------------------------------------------------
-- Active tables: delivery
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS delivery_panchayats (id INTEGER PRIMARY KEY AUTOINCREMENT, state TEXT NOT NULL DEFAULT 'Kerala', district TEXT NOT NULL, block_name TEXT, panchayat_name TEXT NOT NULL, code TEXT UNIQUE, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(state,district,block_name,panchayat_name));

CREATE TABLE IF NOT EXISTS delivery_partners (id INTEGER PRIMARY KEY AUTOINCREMENT, company_name TEXT NOT NULL, contact_name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE UNIQUE, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','suspended','rejected')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);

CREATE TABLE IF NOT EXISTS delivery_partner_users (partner_id INTEGER NOT NULL, account_id INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'owner' CHECK(role IN ('owner','manager','dispatcher','delivery_person')), status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(partner_id,account_id), UNIQUE(account_id), FOREIGN KEY(partner_id) REFERENCES delivery_partners(id), FOREIGN KEY(account_id) REFERENCES user_accounts(id));

CREATE TABLE IF NOT EXISTS delivery_partner_service_areas (id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id INTEGER NOT NULL, panchayat_id INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(partner_id,panchayat_id), FOREIGN KEY(partner_id) REFERENCES delivery_partners(id), FOREIGN KEY(panchayat_id) REFERENCES delivery_panchayats(id));

CREATE TABLE IF NOT EXISTS delivery_partner_hours (partner_id INTEGER NOT NULL, weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6), opens_at TEXT, closes_at TEXT, is_closed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(partner_id,weekday), FOREIGN KEY(partner_id) REFERENCES delivery_partners(id));

CREATE TABLE IF NOT EXISTS delivery_partner_pricing (id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id INTEGER NOT NULL, min_distance_km REAL NOT NULL, max_distance_km REAL NOT NULL, base_fee_inr REAL NOT NULL, included_weight_kg REAL NOT NULL DEFAULT 1, extra_per_kg_inr REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(partner_id) REFERENCES delivery_partners(id), CHECK(min_distance_km>=0 AND max_distance_km>min_distance_km AND base_fee_inr>=0 AND included_weight_kg>=0 AND extra_per_kg_inr>=0));

CREATE TABLE IF NOT EXISTS delivery_partner_parcel_rules (partner_id INTEGER PRIMARY KEY, max_weight_kg REAL, max_length_cm REAL, max_width_cm REAL, max_height_cm REAL, accepted_categories_json TEXT NOT NULL DEFAULT '[]', prohibited_items_text TEXT NOT NULL DEFAULT '', accepts_fragile INTEGER NOT NULL DEFAULT 0, special_handling_text TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(partner_id) REFERENCES delivery_partners(id));

CREATE TABLE IF NOT EXISTS delivery_partner_policies (partner_id INTEGER PRIMARY KEY, cancellation_fee_requested REAL NOT NULL DEFAULT 0, cancellation_fee_accepted REAL NOT NULL DEFAULT 0, cancellation_fee_assigned REAL NOT NULL DEFAULT 0, cancellation_fee_picked_up REAL NOT NULL DEFAULT 0, cancellation_fee_out_for_delivery REAL NOT NULL DEFAULT 0, terms_text TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(partner_id) REFERENCES delivery_partners(id));

CREATE TABLE IF NOT EXISTS delivery_person_profiles (partner_id INTEGER NOT NULL, account_id INTEGER NOT NULL, phone TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(partner_id,account_id), FOREIGN KEY(partner_id,account_id) REFERENCES delivery_partner_users(partner_id,account_id));

CREATE TABLE IF NOT EXISTS delivery_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_account_id INTEGER NOT NULL, partner_id INTEGER NOT NULL, pickup_address TEXT NOT NULL, pickup_lat REAL NOT NULL, pickup_lng REAL NOT NULL, pickup_panchayat_id INTEGER NOT NULL, dropoff_address TEXT NOT NULL, dropoff_lat REAL NOT NULL, dropoff_lng REAL NOT NULL, dropoff_panchayat_id INTEGER NOT NULL, sender_name TEXT NOT NULL, sender_phone TEXT NOT NULL, recipient_name TEXT NOT NULL, recipient_phone TEXT NOT NULL, parcel_category TEXT NOT NULL, weight_kg REAL NOT NULL, fragile INTEGER NOT NULL DEFAULT 0, road_distance_km REAL NOT NULL, estimated_minutes INTEGER NOT NULL, quoted_fee_inr REAL NOT NULL, status TEXT NOT NULL DEFAULT 'requested', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(customer_account_id) REFERENCES user_accounts(id), FOREIGN KEY(partner_id) REFERENCES delivery_partners(id), FOREIGN KEY(pickup_panchayat_id) REFERENCES delivery_panchayats(id), FOREIGN KEY(dropoff_panchayat_id) REFERENCES delivery_panchayats(id));

CREATE TABLE IF NOT EXISTS delivery_request_assignments (request_id INTEGER PRIMARY KEY, partner_id INTEGER NOT NULL, delivery_person_account_id INTEGER NOT NULL, assigned_by_account_id INTEGER NOT NULL, assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(request_id) REFERENCES delivery_requests(id), FOREIGN KEY(partner_id) REFERENCES delivery_partners(id), FOREIGN KEY(delivery_person_account_id) REFERENCES user_accounts(id), FOREIGN KEY(assigned_by_account_id) REFERENCES user_accounts(id));

CREATE TABLE IF NOT EXISTS delivery_request_events (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER NOT NULL, partner_id INTEGER NOT NULL, actor_account_id INTEGER NOT NULL, event_type TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(request_id) REFERENCES delivery_requests(id), FOREIGN KEY(partner_id) REFERENCES delivery_partners(id), FOREIGN KEY(actor_account_id) REFERENCES user_accounts(id));

CREATE TABLE IF NOT EXISTS delivery_delivery_otps (request_id INTEGER PRIMARY KEY, otp_salt TEXT NOT NULL, otp_hash TEXT NOT NULL, otp_cipher TEXT NOT NULL, expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(request_id) REFERENCES delivery_requests(id));

-- ---------------------------------------------------------------------------
-- Legacy tables present in production but not used by worker.js or any page.
-- Kept here so the baseline matches production exactly; see docs/SCHEMA_REVIEW.md
-- for the proposed cleanup. Do not build new features on these.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS service_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS provider_services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id),
  category_id INTEGER NOT NULL REFERENCES service_categories(id),
  service_title TEXT NOT NULL,
  description TEXT,
  starting_price REAL,
  price_unit TEXT,
  service_area TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id),
  category_id INTEGER NOT NULL REFERENCES service_categories(id),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  service_date TEXT,
  service_time TEXT,
  pickup_location TEXT,
  destination TEXT,
  district TEXT,
  request_details TEXT,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'accepted', 'declined', 'cancelled', 'completed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id),
  booking_id INTEGER UNIQUE REFERENCES bookings(id),
  customer_name TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'published', 'hidden')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_auth_identities_account ON auth_identities(account_id);
CREATE INDEX IF NOT EXISTS idx_availability_activations_provider ON provider_availability_activations(provider_id, created_at);
CREATE INDEX IF NOT EXISTS idx_booking_requests_customer ON booking_requests(customer_account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_booking_requests_provider ON booking_requests(provider_id, created_at);
-- Despite its name, this index is on booking_requests (live table), not bookings.
CREATE INDEX IF NOT EXISTS idx_bookings_provider ON booking_requests(provider_id);
CREATE INDEX IF NOT EXISTS idx_customer_reviews_provider_status ON customer_reviews(provider_id, status);
CREATE INDEX IF NOT EXISTS idx_delivery_assignments_person ON delivery_request_assignments(delivery_person_account_id,assigned_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_panchayat_unique ON delivery_panchayats(state,district,COALESCE(block_name,''),panchayat_name);
CREATE INDEX IF NOT EXISTS idx_delivery_panchayats_district ON delivery_panchayats(state,district,active,panchayat_name);
CREATE INDEX IF NOT EXISTS idx_delivery_partner_areas_panchayat ON delivery_partner_service_areas(panchayat_id,active,partner_id);
CREATE INDEX IF NOT EXISTS idx_delivery_partner_users_partner ON delivery_partner_users(partner_id,status,role);
CREATE INDEX IF NOT EXISTS idx_delivery_partners_status ON delivery_partners(status,company_name);
CREATE INDEX IF NOT EXISTS idx_delivery_pricing_partner ON delivery_partner_pricing(partner_id,active,min_distance_km);
CREATE INDEX IF NOT EXISTS idx_delivery_request_events_request ON delivery_request_events(request_id,created_at);
CREATE INDEX IF NOT EXISTS idx_delivery_requests_customer ON delivery_requests(customer_account_id,created_at);
CREATE INDEX IF NOT EXISTS idx_delivery_requests_partner ON delivery_requests(partner_id,status,created_at);
CREATE INDEX IF NOT EXISTS idx_providers_category ON providers(category_id);
CREATE INDEX IF NOT EXISTS idx_providers_district ON providers(district);
CREATE INDEX IF NOT EXISTS idx_providers_location ON providers(district, town);
CREATE INDEX IF NOT EXISTS idx_providers_status ON providers(status);
CREATE INDEX IF NOT EXISTS idx_providers_status_category ON providers(status, category_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_booking_unique ON customer_reviews(booking_request_id) WHERE booking_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reviews_provider ON reviews(provider_id);
CREATE INDEX IF NOT EXISTS idx_service_recipients_provider ON service_request_recipients(provider_id,status);
CREATE INDEX IF NOT EXISTS idx_service_requests_customer ON service_requests(customer_account_id,created_at);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expiry ON user_sessions(expires_at);
