-- Drop four tables that exist in production but are not used by worker.js or any
-- page: reviews, bookings, provider_services, service_categories.
-- (idx_reviews_provider is dropped together with its table.)
--
-- Before this ran in production (2026-12-17): bookings, reviews and
-- provider_services had 0 rows; service_categories had 5 rows, saved in
-- docs/backups/legacy_service_categories_2026-12-17.sql.
--
-- Children are dropped before the tables they reference. IF EXISTS makes this a
-- no-op where the tables are already gone (production, nearestor-test-db).
DROP TABLE IF EXISTS reviews;
DROP TABLE IF EXISTS bookings;
DROP TABLE IF EXISTS provider_services;
DROP TABLE IF EXISTS service_categories;
