-- Panchayat boundary based routing and explicit store/customer Panchayat IDs.
ALTER TABLE store_profiles ADD COLUMN panchayat_id INTEGER REFERENCES delivery_panchayats(id);
ALTER TABLE store_order_intents ADD COLUMN delivery_panchayat_id INTEGER REFERENCES delivery_panchayats(id);
CREATE INDEX IF NOT EXISTS idx_store_profiles_panchayat ON store_profiles(panchayat_id);
CREATE INDEX IF NOT EXISTS idx_store_orders_panchayat ON store_order_intents(delivery_panchayat_id);
CREATE TABLE IF NOT EXISTS delivery_panchayat_boundaries (panchayat_id INTEGER PRIMARY KEY REFERENCES delivery_panchayats(id) ON DELETE CASCADE,geometry_json TEXT NOT NULL,source TEXT NOT NULL DEFAULT 'unverified',source_version TEXT NOT NULL DEFAULT '',verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);