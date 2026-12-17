-- Backup of the only legacy-table data in production before the legacy tables
-- were dropped (see migrations/0003_drop_legacy_tables.sql, docs/SCHEMA_REVIEW.md).
-- Taken 2026-12-17 from kerala-marketplace-db. The other three legacy tables
-- (bookings, reviews, provider_services) were empty.
--
-- To restore: first re-create the table from migrations/0002_baseline_production_schema.sql
-- (service_categories), then run these statements. This file is NOT in migrations/
-- on purpose, so it is never applied automatically.

INSERT INTO service_categories (id, name, slug, description, is_active, created_at) VALUES (1, 'Taxi & Transport', 'taxi-transport', 'Taxis and transport services', 1, '2026-10-16 20:59:55');
INSERT INTO service_categories (id, name, slug, description, is_active, created_at) VALUES (2, 'Vehicle Rental', 'vehicle-rental', 'Cars and vehicles for rent', 1, '2026-10-16 20:59:55');
INSERT INTO service_categories (id, name, slug, description, is_active, created_at) VALUES (3, 'Equipment Rental', 'equipment-rental', 'Tools and equipment for rent', 1, '2026-10-16 20:59:55');
INSERT INTO service_categories (id, name, slug, description, is_active, created_at) VALUES (4, 'Labour & Workers', 'labour-workers', 'Skilled workers and labour', 1, '2026-10-16 20:59:55');
INSERT INTO service_categories (id, name, slug, description, is_active, created_at) VALUES (5, 'Home & Other Services', 'home-other-services', 'Home maintenance and local services', 1, '2026-10-16 20:59:55');
