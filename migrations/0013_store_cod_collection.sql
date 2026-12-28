-- Store COD collection controls and per-item price snapshot. Additive only.
ALTER TABLE store_order_intents ADD COLUMN agreed_unit_price_inr REAL;
ALTER TABLE delivery_settlements ADD COLUMN cod_collection_method TEXT CHECK(cod_collection_method IS NULL OR cod_collection_method IN ('cash','upi'));
ALTER TABLE delivery_settlements ADD COLUMN cod_total_collected_inr REAL;
ALTER TABLE delivery_settlements ADD COLUMN cod_collected_at TEXT;
