-- Allow the stock-arrangement workflow to use the stock_arranging order state.
-- Preserve dependent order-item rows while rebuilding the parent order table.
-- delivery_settlements is retained in place; its current row count must be zero
-- before this migration is applied because it has a NO ACTION foreign key.

-- Save the child rows first. Dropping store_order_intents while this child table
-- exists would invoke ON DELETE CASCADE and erase these records.
CREATE TABLE store_order_items_backup AS
SELECT * FROM store_order_items;

DROP TABLE store_order_items;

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

-- Recreate the child table and restore every saved row and its original ID.
CREATE TABLE store_order_items (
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

INSERT INTO store_order_items (
  id,order_id,product_id,product_name,quantity,
  quoted_unit_price_inr,agreed_unit_price_inr,line_total_inr,created_at
)
SELECT
  id,order_id,product_id,product_name,quantity,
  quoted_unit_price_inr,agreed_unit_price_inr,line_total_inr,created_at
FROM store_order_items_backup;

DROP TABLE store_order_items_backup;

CREATE INDEX IF NOT EXISTS idx_store_order_items_order
  ON store_order_items(order_id,id);
CREATE INDEX IF NOT EXISTS idx_store_order_intents_store
  ON store_order_intents(store_id,status,created_at);
CREATE INDEX IF NOT EXISTS idx_store_order_intents_customer
  ON store_order_intents(customer_account_id,created_at);
CREATE INDEX IF NOT EXISTS idx_store_orders_stock_reminder
  ON store_order_intents(status,stock_customer_response,stock_expected_date,stock_reminder_sent_at);
