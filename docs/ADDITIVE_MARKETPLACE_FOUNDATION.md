# Additive business and category foundation (migration 0004)

Migration `0004_add_business_and_category_foundation.sql` adds optional
business identity, branch mapping, category translation and category alias
tables. It is intentionally additive and contains no data backfill.

## Data model

- `business_profiles`: a business identity owned by an existing user account;
  the optional primary provider link points to an existing provider listing.
- `business_branches`: maps an existing provider listing to a business and
  stores branch metadata. Address, contact, category and coordinates remain
  authoritative in the existing `providers` row.
- `business_profile_members`: optional account-level access for business
  owners, administrators, managers and viewers. No shared credentials.
- `category_translations`: language-specific category names/descriptions for
  `en`, `ml` and `hi`.
- `category_aliases`: language-specific search synonyms resolving to an
  existing canonical category.

## Compatibility and safety

- Existing provider IDs and all existing records remain unchanged.
- No existing table or column is altered, renamed or dropped.
- No existing provider is automatically converted into a business profile or
  branch. That mapping requires a deliberate, reviewed backfill later.
- Existing category fields (`name`, `name_ml`, `name_hi`) remain intact.
  Existing pages and API responses therefore continue to work unchanged.
- All relationships use foreign keys to the production baseline tables.
- New indexes are scoped to the new tables.
- `IF NOT EXISTS` makes object creation repeat-safe for an already-present
  object; Cloudflare D1 migration history remains the authoritative runner.

## Validation sequence

1. Confirm the target is `nearestor-test-db` (never
   `kerala-marketplace-db`) and that migrations 0001-0003 are applied.
2. Apply migration 0004 to the test database only.
3. Verify the five new tables, all indexes and foreign keys exist.
4. Insert and remove test-only business/profile/branch/member/category
   translation/alias records; verify uniqueness and foreign-key constraints.
5. Run the existing registration, login, provider search, customer booking,
   provider quote/status, review and delivery smoke tests.
6. Verify old API responses and existing provider/category IDs are unchanged.
7. Export and verify a fresh production backup before proposing any production
   migration. Production rollout is a separate, explicit operation.

## Rollback

Before application, discard the unapplied migration. After application, do not
edit or delete the migration file and do not run an automatic destructive
rollback. Use a reviewed forward-fix migration; the new tables are not used by
the current Worker until a later application release explicitly adopts them.
