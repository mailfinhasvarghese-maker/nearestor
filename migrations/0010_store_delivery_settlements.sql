-- Store delivery payment and settlement ledger. Additive only; existing records remain intact.
ALTER TABLE store_profiles ADD COLUMN upi_id TEXT NOT NULL DEFAULT '';
ALTER TABLE store_profiles ADD COLUMN upi_qr_image_key TEXT;
ALTER TABLE store_profiles ADD COLUMN upi_enabled INTEGER NOT NULL DEFAULT 0 CHECK(upi_enabled IN (0,1));
ALTER TABLE store_profiles ADD COLUMN upi_verified INTEGER NOT NULL DEFAULT 0 CHECK(upi_verified IN (0,1));
ALTER TABLE store_profiles ADD COLUMN cod_enabled INTEGER NOT NULL DEFAULT 1 CHECK(cod_enabled IN (0,1));
-- If delivery_person collects COD product money, it is tracked as shop money held by the delivery team.
-- If shop_direct, the customer pays the shop at the door and the delivery person collects only the delivery fee.
ALTER TABLE store_profiles ADD COLUMN cod_collection_mode TEXT NOT NULL DEFAULT 'delivery_person'
  CHECK(cod_collection_mode IN ('delivery_person','shop_direct'));

ALTER TABLE store_order_intents ADD COLUMN agreed_product_total_inr REAL;
ALTER TABLE store_order_intents ADD COLUMN product_payment_method TEXT
  CHECK(product_payment_method IS NULL OR product_payment_method IN ('upi','cod'));
ALTER TABLE store_order_intents ADD COLUMN product_payment_status TEXT NOT NULL DEFAULT 'not_selected'
  CHECK(product_payment_status IN ('not_selected','awaiting_payment','payment_submitted','payment_confirmed','cod_selected','cod_collected','payment_failed','refunded'));
ALTER TABLE store_order_intents ADD COLUMN product_payment_utr TEXT;
ALTER TABLE store_order_intents ADD COLUMN product_payment_confirmed_by INTEGER REFERENCES user_accounts(id);
ALTER TABLE store_order_intents ADD COLUMN product_payment_confirmed_at TEXT;
ALTER TABLE store_order_intents ADD COLUMN delivery_charge_payer TEXT
  CHECK(delivery_charge_payer IS NULL OR delivery_charge_payer IN ('shop','customer'));
ALTER TABLE store_order_intents ADD COLUMN delivery_fee_inr REAL;

-- Each delivery partner owns its team payout rate. A snapshot is copied into each settlement
-- when a delivery is assigned/completed, so future rate changes cannot rewrite old orders.
CREATE TABLE delivery_partner_store_payout_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  partner_id INTEGER NOT NULL REFERENCES delivery_partners(id),
  payout_inr REAL NOT NULL CHECK(payout_inr >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  updated_by_account_id INTEGER REFERENCES user_accounts(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(partner_id)
);

-- Financial record for a store-linked delivery. Product money and delivery money are separate.
CREATE TABLE delivery_settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_request_id INTEGER NOT NULL UNIQUE REFERENCES delivery_requests(id),
  store_order_id INTEGER NOT NULL REFERENCES store_order_intents(id),
  store_id INTEGER NOT NULL REFERENCES store_profiles(id),
  partner_id INTEGER NOT NULL REFERENCES delivery_partners(id),
  delivery_person_account_id INTEGER REFERENCES user_accounts(id),
  product_total_inr REAL NOT NULL DEFAULT 0 CHECK(product_total_inr >= 0),
  product_payment_method TEXT NOT NULL CHECK(product_payment_method IN ('upi','cod')),
  product_payment_status TEXT NOT NULL DEFAULT 'awaiting_payment'
    CHECK(product_payment_status IN ('awaiting_payment','payment_submitted','payment_confirmed','cod_selected','cod_collected','payment_failed','refunded')),
  product_payment_utr TEXT,
  product_payment_confirmed_by INTEGER REFERENCES user_accounts(id),
  product_payment_confirmed_at TEXT,
  delivery_fee_inr REAL NOT NULL DEFAULT 0 CHECK(delivery_fee_inr >= 0),
  delivery_charge_payer TEXT NOT NULL CHECK(delivery_charge_payer IN ('shop','customer')),
  delivery_fee_payment_method TEXT NOT NULL DEFAULT 'cash' CHECK(delivery_fee_payment_method IN ('cash','upi')),
  delivery_fee_status TEXT NOT NULL DEFAULT 'pending' CHECK(delivery_fee_status IN ('pending','collected','settled','waived')),
  delivery_person_payout_inr REAL NOT NULL DEFAULT 0 CHECK(delivery_person_payout_inr >= 0),
  delivery_partner_due_inr REAL NOT NULL DEFAULT 0 CHECK(delivery_partner_due_inr >= 0),
  nearestor_commission_inr REAL NOT NULL DEFAULT 0 CHECK(nearestor_commission_inr >= 0),
  cod_collection_mode TEXT NOT NULL DEFAULT 'delivery_person'
    CHECK(cod_collection_mode IN ('delivery_person','shop_direct')),
  product_cash_collected_by INTEGER REFERENCES user_accounts(id),
  product_cash_collected_at TEXT,
  delivery_fee_collected_by INTEGER REFERENCES user_accounts(id),
  delivery_fee_collected_at TEXT,
  partner_settled_at TEXT,
  store_settled_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_delivery_settlements_store ON delivery_settlements(store_id,product_payment_status,created_at);
CREATE INDEX idx_delivery_settlements_partner ON delivery_settlements(partner_id,delivery_fee_status,created_at);
CREATE INDEX idx_delivery_settlements_person ON delivery_settlements(delivery_person_account_id,delivery_fee_status,created_at);

ALTER TABLE delivery_settlements ADD COLUMN settlement_status TEXT NOT NULL DEFAULT 'open' CHECK(settlement_status IN ('open','cancelled','completed'));
ALTER TABLE delivery_settlements ADD COLUMN delivery_person_paid_at TEXT;
ALTER TABLE delivery_settlements ADD COLUMN delivery_person_paid_by INTEGER REFERENCES user_accounts(id);

CREATE TABLE delivery_settlement_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  settlement_id INTEGER NOT NULL REFERENCES delivery_settlements(id),
  actor_account_id INTEGER REFERENCES user_accounts(id),
  event_type TEXT NOT NULL,
  amount_inr REAL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_delivery_settlement_events ON delivery_settlement_events(settlement_id,created_at);
