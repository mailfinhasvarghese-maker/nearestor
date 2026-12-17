# Nearestor database schema review

Date: 2026-12-16. Source: a read-only, schema-only export of the production D1
database `kerala-marketplace-db` (31 tables, 26 indexes). No data was copied,
and nothing in production was changed.

`migrations/0002_baseline_production_schema.sql` is that export as an
idempotent baseline (`IF NOT EXISTS` throughout). It was checked against
production with a content signature (object count plus character, letter and
punctuation counts over every definition); all values matched exactly.

## 1. Production behaves differently from a bootstrap-built database

`runSchema()` in `worker.js` runs `CREATE TABLE IF NOT EXISTS` statements that
are no-ops on production but define a *different* schema on any fresh database
(a new preview or test database, for example). Differences found:

| Table | Production | Created by `runSchema()` |
|---|---|---|
| `booking_requests` | `status` CHECK: pending, accepted, declined, completed, cancelled | no CHECK |
| `providers` | `status` CHECK: pending, active, suspended, rejected; `category_id` references `categories(id)` | neither |
| `categories` | `name` and `slug` are case-sensitive UNIQUE; icon default `'🧰'` | `COLLATE NOCASE`; icon default `'grid'` |

Consequence: tests run against a bootstrap-built database can pass while the
same code fails in production. This is exactly how bug 2 below stayed hidden.
Apply `0002` to a fresh database **before its first request** so that it
matches production.

## 2. Bug found and fixed: provider "Reject request" failed in production

`POST /api/provider/booking-status` wrote `status = 'rejected'`, but the
production CHECK constraint only allows `declined`. Every rejection returned a
500 error. A bootstrap-built database has no CHECK, which hid it.

Fixed in the same change as this document: the Worker now stores `declined`
(and still accepts either word from clients). The admin dashboard's Rejected
counter and filter, and the provider dashboard's "This request was rejected"
note, now recognise `declined`. Regression test: build a database from `0002`,
reject a booking, expect HTTP 200 and stored status `declined`.

## 3. Legacy tables (proposal only, nothing executed)

Four production tables are not referenced by `worker.js` or any page:

| Table | Rows (2026-12-16) | Notes |
|---|---|---|
| `bookings` | 0 | superseded by `booking_requests` |
| `reviews` | 0 | superseded by `customer_reviews`; owns `idx_reviews_provider` |
| `provider_services` | 0 | never used |
| `service_categories` | 5 | superseded by `categories`; referenced by the three tables above |

Proposed cleanup, **not** placed in `migrations/` so it cannot be applied by
accident (`wrangler d1 migrations apply` runs everything in that directory):

```sql
-- Order matters: children first.
DROP TABLE IF EXISTS reviews;
DROP TABLE IF EXISTS bookings;
DROP TABLE IF EXISTS provider_services;
DROP TABLE IF EXISTS service_categories;
```

Preconditions before anyone runs this:

1. A verified export of production (`wrangler d1 export kerala-marketplace-db`),
   stored outside the database.
2. Look at the 5 `service_categories` rows and confirm nothing needs them.
3. Run it against a non-production copy first and repeat the smoke tests in
   `migrations/README.md`.
4. Separate, explicit approval for the production run (per the migration policy).

Note: `idx_bookings_provider` is an index on `booking_requests`, not on
`bookings`. It is live; do not drop it with the legacy tables.

## 4. Removal of `ensureSchema()` (done)

1. Apply `0002` to a fresh non-production database and run the smoke tests
   listed in `migrations/README.md`.
2. The Worker does not need DDL at request time. Verified on 2026-12-16: against
   a database built from `0002`, the bootstrap created no objects, added no
   columns and altered no definitions (57 objects before and after).
3. `ensureSchema()` / `runSchema()` and the per-request call are removed
   (`worker.js` has no `CREATE`/`ALTER` statements left). Deploy to a preview
   first. A preview database must be built from `migrations/` before use; the
   preview database `nearestor-test-db` already is.
4. Execute the legacy-table cleanup in section 3 as a separate, approved change.
