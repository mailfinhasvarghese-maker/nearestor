-- Preserve the customer's chosen delivery address on the store order request.
ALTER TABLE store_order_intents ADD COLUMN delivery_address_id INTEGER REFERENCES customer_addresses(id);
ALTER TABLE store_order_intents ADD COLUMN delivery_address_text TEXT;
ALTER TABLE store_order_intents ADD COLUMN delivery_latitude REAL;
ALTER TABLE store_order_intents ADD COLUMN delivery_longitude REAL;
