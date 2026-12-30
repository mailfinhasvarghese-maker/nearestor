-- Add a type for each selectable Kerala local body.
-- Existing records remain Grama Panchayats unless explicitly classified.
ALTER TABLE delivery_panchayats
ADD COLUMN local_body_type TEXT NOT NULL DEFAULT 'grama_panchayat'
CHECK(local_body_type IN ('grama_panchayat','municipality','corporation'));
