-- Additive Store Provider marketplace foundation. No existing data is altered.
CREATE TABLE IF NOT EXISTS store_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL UNIQUE REFERENCES user_accounts(id),
  store_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  district TEXT NOT NULL,
  town TEXT NOT NULL DEFAULT '',
  latitude REAL,
  longitude REAL,
  working_hours_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','suspended')),
  plan_tier TEXT NOT NULL DEFAULT 'free' CHECK(plan_tier IN ('free','premium')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS store_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES store_profiles(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 100,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(store_id,name)
);
CREATE TABLE IF NOT EXISTS store_products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES store_profiles(id),
  category_id INTEGER REFERENCES store_categories(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_inr REAL,
  unit_label TEXT NOT NULL DEFAULT '',
  available INTEGER NOT NULL DEFAULT 1,
  image_key TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS store_order_intents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES store_profiles(id),
  customer_account_id INTEGER NOT NULL REFERENCES user_accounts(id),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  product_summary TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  quoted_product_total_inr REAL,
  status TEXT NOT NULL DEFAULT 'awaiting_shop_confirmation'
    CHECK(status IN ('awaiting_shop_confirmation','confirmed','ready_for_pickup','delivery_booked','cancelled')),
  delivery_request_id INTEGER REFERENCES delivery_requests(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS store_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES store_profiles(id),
  customer_account_id INTEGER REFERENCES user_accounts(id),
  reviewer_name TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
  review_text TEXT NOT NULL DEFAULT '',
  store_reply TEXT,
  status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('published','hidden')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_store_profiles_status ON store_profiles(status,store_name);
CREATE INDEX IF NOT EXISTS idx_store_categories_store ON store_categories(store_id,active,sort_order);
CREATE INDEX IF NOT EXISTS idx_store_products_store ON store_products(store_id,available,name);
CREATE INDEX IF NOT EXISTS idx_store_order_intents_store ON store_order_intents(store_id,status,created_at);
CREATE INDEX IF NOT EXISTS idx_store_order_intents_customer ON store_order_intents(customer_account_id,created_at);
CREATE INDEX IF NOT EXISTS idx_store_reviews_store ON store_reviews(store_id,status,created_at);
