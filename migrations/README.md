# Nearestor D1 migrations

Nearestor stores ordered SQL migration files in this directory. Production migration
history requires special handling because the production database predates the
current Wrangler migration workflow.

## Verified production state (2026-12-27)

Production database: `kerala-marketplace-db`.

- The production database has **no `d1_migrations` table**. Wrangler therefore
  cannot safely infer which historical files have already been applied.
- Migration `0003_drop_legacy_tables.sql` was applied to production on
  2026-12-17 after the legacy-table data backup and owner approval.
- Migration `0004_add_business_and_category_foundation.sql` is **not applied**.
  Its five business/category foundation tables were absent in the production
  schema inspection.
- The `password_reset_tokens` table from migration `0005_password_reset_tokens.sql`
  exists in production.
- Migration `0006_automatic_delivery_dispatch.sql` was applied manually to
  production on 2026-12-19. Its four tables and three indexes were verified.
- The pre-migration Time Travel bookmark was retained. No restore was performed.
- The application and production bindings use the production D1 database and
  production R2 bucket only. Isolated delivery test resources have been retired.

The exact applied state of migrations `0001` and `0002` is **not recorded in
Cloudflare migration history**. Their SQL is a baseline/no-op on the existing
production schema, but do not infer their historical execution from that fact.

## Critical production safety rule

**Do not run `wrangler d1 migrations apply` against production until the
migration ledger has been deliberately reconciled.** Do not create a
`d1_migrations` table and do not insert guessed migration rows. In particular,
a naive first migration run could execute `0004` even though it is intentionally
not part of the current production schema.

Before re-enabling automated production migrations:

1. Take and verify a current production backup.
2. Compare the live production schema with every migration file.
3. Decide explicitly whether optional migration `0004` should remain unapplied
   or be deployed as a separate feature.
4. Establish a reviewed baseline/ledger strategy that records only verified
   production state and prevents replay of already-applied migrations.
5. Test that exact strategy on a disposable D1 database before touching
   production.
6. Record the resulting production ledger and verification evidence here.

Until those steps are complete, production schema changes must use a separately
reviewed, explicitly approved SQL rollout with before/after verification.

## Migration file notes

- `0001_baseline_marker.sql` is an intentional no-op baseline marker.
- `0002_baseline_production_schema.sql` is a schema-only baseline export. It is
  intended for fresh non-production databases; production already has its
  application schema.
- `0003_drop_legacy_tables.sql` drops four unused legacy tables. It was
  applied to production on 2026-12-17 after backup.
- `0004_add_business_and_category_foundation.sql` adds optional business
  profiles, branch mappings, business members, category translations and
  aliases. It is not applied to production.
- `0005_password_reset_tokens.sql` adds hashed, one-time password-reset
  tokens. Its table exists in production.
- `0006_automatic_delivery_dispatch.sql` adds delivery-person presence,
  ratings, dispatch attempts and partner dispatch settings. It was applied
  manually and verified on production on 2026-12-19.

- `0007_notifications.sql` adds the `notifications` table and notification
  triggers. The live production schema inspection on 2026-12-27 confirmed that
  the `notifications` table exists. Trigger definitions still need to be
  compared with this migration before marking the file fully reconciled.
  Deploy the Worker before any missing trigger is added: D1 counts trigger
  writes in `meta.changes`, so row-count checks must use `< 1`, never `!== 1`.


- `0009_store_provider_marketplace.sql` was applied manually to production on
  2026-12-27. The five tables (`store_profiles`, `store_categories`,
  `store_products`, `store_order_intents`, `store_reviews`) were verified.
- `0010_store_delivery_settlements.sql` was applied manually in smaller SQL
  batches on 2026-12-27. The three settlement tables and Store Provider payment
  fields were verified, including `settlement_status`,
  `delivery_person_paid_at` and `delivery_person_paid_by` on
  `delivery_settlements`. Existing production records were not intentionally
  modified or deleted by this additive rollout.
- The production migration ledger remains unreconciled. Do not run the generic
  Wrangler migration runner against production. The manual application of
  `0009` and `0010` does not authorize replaying either file.

## Backup and rollback policy

- Export and verify a backup before each production schema change.
- Prefer additive changes and compatibility reads/writes during rollout.
- Do not drop or rename existing tables or columns in an initial migration.
- If a migration fails, stop and inspect the target and ledger; do not blindly
  rerun modified SQL.
- For an applied migration, use a reviewed forward-fix migration. Reverting
  Worker code does not reverse database changes.
- Production migration and deployment are separate operations and require
  separate review.

## Password recovery email configuration

The Worker password recovery endpoints require:
- Secret `RESEND_API_KEY`: an API key from Resend.
- Variable `RESEND_FROM_EMAIL`: a sender identity verified in Resend, for
  example `Nearestor <no-reply@nearestor.com>`.

Verify the sending domain and DNS records in Resend before enabling these
settings. Reset tokens are stored only as SHA-256 hashes, expire after 30
minutes, and are invalidated after use. A successful reset revokes all existing
sessions and signs the user in with a new session.

- `0008_customer_account_addresses.sql` adds the account contact phone field,
  per-account saved addresses and expiring email-change verification tokens.
  The live production schema inspection on 2026-12-27 confirmed the `phone`
  field, `customer_addresses` table and `account_email_change_tokens` table.
  These objects are present; compare all indexes and constraints with the
  migration before marking its full state reconciled.

- `0011_store_business_category.sql` adds the required business category field to store profiles for unified shop/restaurant registration. It is additive and does not alter existing records.

- `0013_store_cod_collection.sql` adds the store-confirmed per-item price snapshot and records the collection method, total COD amount and timestamp for store-linked delivery settlements. It is additive only and has not been applied to production. Apply it manually only after a verified backup and explicit review; do not use the generic Wrangler migration runner while the production migration ledger remains unreconciled.

- `0012_legal_acceptances.sql` adds an append-only, versioned legal-consent
  ledger linked to `user_accounts`. It records policy key/version, account
  role, acceptance timestamp, request IP and user-agent metadata. It is additive
  and does not rewrite or delete existing account data. The Worker changes in
  the legal-acceptance feature require this table. **It has not been applied to
  production.** Because production migration history remains unreconciled, do
  not run the generic Wrangler migration runner. Review and apply this SQL
  manually to the production D1 database after taking a verified backup, then
  verify the table and indexes before deploying the Worker code.


- `0014_store_order_items.sql` adds line-item records for multi-product, single-store customer carts. It is additive and retains the existing `store_order_intents` row as the order header for compatibility with delivery booking and settlement. **Not yet applied to production.** Take and verify a production backup, review and apply this SQL manually, then verify the table and index before deploying the Worker or Pages code. Do not use the generic Wrangler migration runner while the production migration ledger remains unreconciled.

- `0015_store_order_delivery_address.sql` stores the selected customer address snapshot on each store order request. It is additive and must be backed up, manually applied and verified in production before deploying the checkout Worker. Do not use the generic Wrangler migration runner while the production migration ledger remains unreconciled.


- `0017_store_order_stock_status.sql` rebuilds `store_order_intents` with the existing production columns and adds `stock_arranging` to the status CHECK constraint. It preserves order IDs and row data and recreates the known order indexes. It uses deferred foreign-key checking while replacing the parent table referenced by `store_order_items` and `delivery_settlements`. Apply manually only after a fresh verified production backup; inspect the migration and verify row counts, foreign-key integrity, indexes and the new status constraint afterward. Do not run the generic Wrangler migration runner against production.
