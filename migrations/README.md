# Nearestor D1 migrations

Nearestor uses Cloudflare D1's native, ordered SQL migration system. Migration
files are stored in this directory and are applied explicitly, outside normal
Worker request handling.

## Current state

- `0001_baseline_marker.sql` is an intentional no-op. It establishes the
  migration-history boundary without changing any existing tables or records.
- `0002_baseline_production_schema.sql` is the production schema exported
  schema-only on 2026-12-16 and written with `IF NOT EXISTS`, so it is a no-op on
  production. Apply it to a **fresh non-production** database before its first
  request so the database matches production (the Worker's bootstrap omits some
  production constraints). See `docs/SCHEMA_REVIEW.md` for the comparison, a bug
  this exposed, and the proposed legacy-table cleanup.
- The Worker no longer contains the legacy `ensureSchema()` / `runSchema()`
  bootstrap: it never creates or alters tables while serving requests. **Every
  new database (preview, test, local or fresh production) must have these
  migrations applied before the Worker is used with it.** On the existing
  production database this changes nothing, because the bootstrap was a no-op
  there (verified: production's schema already contains every table, column and
  index the bootstrap defined).
- `0003_drop_legacy_tables.sql` drops four unused legacy tables. It was run on
  production on 2026-12-17 after a backup of their only data
  (`docs/backups/`), with the owner's explicit approval. It is a no-op wherever the
  tables are already gone.
- `0004_add_business_and_category_foundation.sql` adds optional business profiles, branch mappings, business members, category translations and category aliases. It creates new tables only; it does not backfill existing listings or modify existing records. It is not yet applied to production. See `docs/ADDITIVE_MARKETPLACE_FOUNDATION.md`.
- `0005_password_reset_tokens.sql` adds a dedicated table for hashed, one-time password-reset tokens. It does not modify existing accounts or sessions. It must be applied before enabling the password-reset endpoints.
- Apart from `0003` above, no structural production D1 migration has been run. Any further production migration needs a verified backup and a separate rollout decision.

## Required sequence before structural migrations

1. Obtain a schema-only snapshot of the current production D1 database and
   create a separate, non-production D1 database with representative test data.
2. Inventory every table, column, index, foreign key and legacy compatibility
   column. Do not infer the live schema from Worker source alone.
3. Build additive SQL migrations against that snapshot. Preserve existing
   provider IDs and existing account, booking, review and delivery records.
   Migration 0004 is the first optional business/category foundation.
4. Apply migrations to the non-production database using Cloudflare D1
   migrations, then run registration, login, provider search, customer booking,
   provider quotation, booking status, review and delivery smoke tests.
5. Confirm existing API responses and identifiers remain unchanged. The Worker
   has already had request-time schema DDL removed; protected admin schema
   inspection is separate from ordinary requests.
6. Take and verify a production backup immediately before any separately
   approved production migration.

## Applying migrations

Use the Cloudflare D1 migration workflow against a **non-production database**
first. Confirm the target database name and ID in the Cloudflare dashboard
before running any command. Do not use a remote migration command against
`kerala-marketplace-db` (the current production database) as part of testing.

Cloudflare tracks applied migration filenames in its D1 migration history.
Keep migration files ordered and immutable after they have been applied.
Create a new migration for every subsequent schema change.

## Backup and rollback policy

- Export a verified backup before each production migration and retain it
  outside the database being changed.
- Prefer additive changes and compatibility reads/writes during rollout.
- Do not drop or rename existing tables or columns as part of an initial
  migration.
- If a migration fails before application, stop and inspect the target and
  migration history; do not blindly rerun modified SQL.
- For an already-applied migration, use a reviewed forward-fix migration.
  Do not assume that reverting Worker code reverses database changes.
- Production migration and deployment require separate explicit approval.

## Password recovery email configuration

The Worker password recovery endpoints require:
- Secret `RESEND_API_KEY`: an API key from Resend.
- Variable `RESEND_FROM_EMAIL`: a sender identity verified in Resend, for example `Nearestor <no-reply@nearestor.com>`.

Verify the sending domain and its DNS records in Resend before enabling these settings. The API never reveals whether an email address has an account. Reset tokens are stored only as SHA-256 hashes, expire after 30 minutes, and are invalidated after use. A successful reset revokes all existing sessions and signs the user in with a new session.

Migration `0005` must first be tested on the non-production D1 database. Do not apply it to production until a current backup is verified and the production migration is explicitly approved.
