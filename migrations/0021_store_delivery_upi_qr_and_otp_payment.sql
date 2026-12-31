-- Partner UPI QR and OTP-first store payment flow.
ALTER TABLE delivery_partners ADD COLUMN upi_qr_data_url TEXT;
ALTER TABLE delivery_delivery_otps ADD COLUMN verified_at TEXT;
