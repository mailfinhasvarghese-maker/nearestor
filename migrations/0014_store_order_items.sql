-- Multi-item cart lines for one-store-per-order checkout.
CREATE TABLE IF NOT EXISTS store_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES store_order_intents(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES store_products(id),
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 100),
  quoted_unit_price_inr REAL,
  agreed_unit_price_inr REAL,
  line_total_inr REAL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_store_order_items_order ON store_order_items(order_id,id);
