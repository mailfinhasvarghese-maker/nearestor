-- Expected stock-arrangement date and customer decision for store orders.
ALTER TABLE store_order_intents ADD COLUMN stock_arrangement_days INTEGER;
ALTER TABLE store_order_intents ADD COLUMN stock_expected_date TEXT;
ALTER TABLE store_order_intents ADD COLUMN stock_customer_response TEXT NOT NULL DEFAULT 'not_required' CHECK(stock_customer_response IN ('not_required','pending','agreed','cancelled'));
ALTER TABLE store_order_intents ADD COLUMN stock_reminder_sent_at TEXT;
CREATE INDEX IF NOT EXISTS idx_store_orders_stock_reminder ON store_order_intents(status,stock_customer_response,stock_expected_date,stock_reminder_sent_at);
