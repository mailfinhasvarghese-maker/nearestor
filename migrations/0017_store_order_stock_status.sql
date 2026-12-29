-- Allow the stock-arrangement workflow to use the stock_arranging order state.
-- Rebuild the order header while preserving all existing columns and rows.
-- Child tables (store_order_items and delivery_settlements) retain their
-- references to the stable store_order_intents table name.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE store_order_intents_rebuild (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES store_profiles(id),
  customer_account_id INTEGER NOT NULL REFERENCES user_accounts(id),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  product_summary TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  quoted_product_total_inr REAL,
  status TEXT NOT NULL DEFAULT 'awaiting_shop_confirmation'
    CHECK(status IN ('awaiting_shop_confirmation','confirmed','ready_for_pickup','delivery_booked','cancelled','stock_arranging')),
  delivery_request_id INTEGER REFERENCES delivery_requests(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  agreed_product_total_inr REAL,
  product_payment_method TEXT
    CHECK(product_payment_method IS NULL OR product_payment_method IN ('upi','cod')),
  product_payment_status TEXT NOT NULL DEFAULT 'not_selected'
    CHECK(product_payment_status IN ('not_selected','awaiting_payment','payment_submitted','payment_confirmed','cod_selected','cod_collected','payment_failed','refunded')),
  product_payment_utr TEXT,
  product_payment_confirmed_by INTEGER REFERENCES user_accounts(id),
  product_payment_confirmed_at TEXT,
  delivery_charge_payer TEXT
    CHECK(delivery_charge_payer IS NULL OR delivery_charge_payer IN ('shop','customer')),
  delivery_fee_inr REAL,
  agreed_unit_price_inr REAL,
  delivery_address_id INTEGER REFERENCES customer_addresses(id),
  delivery_address_text TEXT,
  delivery_latitude REAL,
  delivery_longitude REAL,
  stock_arrangement_days INTEGER,
  stock_expected_date TEXT,
  stock_customer_response TEXT NOT NULL DEFAULT 'not_required'
    CHECK(stock_customer_response IN ('not_required','pending','agreed','cancelled')),
  stock_reminder_sent_at TEXT
);

INSERT INTO store_order_intents_rebuild (
  id,store_id,customer_account_id,customer_name,customer_phone,product_summary,
  quantity,quoted_product_total_inr,status,delivery_request_id,created_at,updated_at,
  agreed_product_total_inr,product_payment_method,product_payment_status,
  product_payment_utr,product_payment_confirmed_by,product_payment_confirmed_at,
  delivery_charge_payer,delivery_fee_inr,agreed_unit_price_inr,
  delivery_address_id,delivery_address_text,delivery_latitude,delivery_longitude,
  stock_arrangement_days,stock_expected_date,stock_customer_response,stock_reminder_sent_at
)
SELECT
  id,store_id,customer_account_id,customer_name,customer_phone,product_summary,
  quantity,quoted_product_total_inr,status,delivery_request_id,created_at,updated_at,
  agreed_product_total_inr,product_payment_method,product_payment_status,
  product_payment_utr,product_payment_confirmed_by,product_payment_confirmed_at,
  delivery_charge_payer,delivery_fee_inr,agreed_unit_price_inr,
  delivery_address_id,delivery_address_text,delivery_latitude,delivery_longitude,
  stock_arrangement_days,stock_expected_date,stock_customer_response,stock_reminder_sent_at
FROM store_order_intents;

DROP TABLE store_order_intents;
ALTER TABLE store_order_intents_rebuild RENAME TO store_order_intents;

CREATE INDEX IF NOT EXISTS idx_store_order_intents_store
  ON store_order_intents(store_id,status,created_at);
CREATE INDEX IF NOT EXISTS idx_store_order_intents_customer
  ON store_order_intents(customer_account_id,created_at);
CREATE INDEX IF NOT EXISTS idx_store_orders_stock_reminder
  ON store_order_intents(status,stock_customer_response,stock_expected_date,stock_reminder_sent_at);
