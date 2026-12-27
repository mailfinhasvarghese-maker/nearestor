-- Add the selected shop/restaurant business category to store profiles.
-- Additive only; existing store records remain valid.
ALTER TABLE store_profiles ADD COLUMN business_category TEXT NOT NULL DEFAULT '';
