# Nearestor 0004 QA fixture (test database only)

This fixture verifies the additive business/category schema from migration 0004.
Run each SQL statement separately in the Cloudflare D1 Console, selecting
**nearestor-test-db**. Never run this fixture against production.

The records are synthetic and use the `qa.nearestor.0004@example.invalid` email.
The password fields are inert placeholders; this account cannot authenticate.

## 1. Create disposable parent records

Run each statement separately:

```sql
INSERT INTO user_accounts (email, display_name, password_salt, password_hash, role, language)
VALUES ('qa.nearestor.0004@example.invalid', 'Nearestor QA Fixture', 'qa-no-login', 'qa-no-login', 'customer', 'en');
```

```sql
INSERT INTO categories (name, slug, description, icon, active, sort_order)
VALUES ('QA Fixture Category', 'qa-fixture-0004', 'Disposable schema QA category', '🧪', 1, 9999);
```

```sql
INSERT INTO providers (business_name, contact_name, phone, email, district, town, address, description, years_experience, status, category_id, is_available)
SELECT 'Nearestor QA Fixture Provider', 'QA Fixture', '0000000000',
       'qa.nearestor.0004@example.invalid', 'QA District', 'QA Town',
       'QA-only address', 'Disposable schema QA provider', 0, 'pending', c.id, 0
FROM categories c
WHERE c.slug = 'qa-fixture-0004';
```

Confirm exactly one row for each marker before proceeding:

```sql
SELECT id, email FROM user_accounts WHERE email = 'qa.nearestor.0004@example.invalid';
```

```sql
SELECT id, name, slug FROM categories WHERE slug = 'qa-fixture-0004';
```

```sql
SELECT id, business_name, category_id FROM providers
WHERE email = 'qa.nearestor.0004@example.invalid';
```

## 2. Exercise migration 0004 tables

Run each statement separately:

```sql
INSERT INTO business_profiles (display_name, legal_name, slug, owner_account_id, primary_provider_id, status)
SELECT 'Nearestor QA Fixture Business', 'Nearestor QA Fixture Business Ltd',
       'qa-fixture-business-0004', a.id, p.id, 'active'
FROM user_accounts a CROSS JOIN providers p
WHERE a.email = 'qa.nearestor.0004@example.invalid'
  AND p.email = 'qa.nearestor.0004@example.invalid';
```

```sql
INSERT INTO business_branches (business_id, provider_id, branch_name, branch_code, is_primary, status)
SELECT b.id, p.id, 'QA Fixture Main Branch', 'QA-0004-MAIN', 1, 'active'
FROM business_profiles b CROSS JOIN providers p
WHERE b.slug = 'qa-fixture-business-0004'
  AND p.email = 'qa.nearestor.0004@example.invalid';
```

```sql
INSERT INTO business_profile_members (business_id, account_id, role, status)
SELECT b.id, a.id, 'owner', 'active'
FROM business_profiles b CROSS JOIN user_accounts a
WHERE b.slug = 'qa-fixture-business-0004'
  AND a.email = 'qa.nearestor.0004@example.invalid';
```

```sql
INSERT INTO category_translations (category_id, language, name, description)
SELECT id, 'ml', 'QA പരീക്ഷണ വിഭാഗം', 'QA fixture translation'
FROM categories WHERE slug = 'qa-fixture-0004';
```

```sql
INSERT INTO category_translations (category_id, language, name, description)
SELECT id, 'hi', 'QA परीक्षण श्रेणी', 'QA fixture translation'
FROM categories WHERE slug = 'qa-fixture-0004';
```

```sql
INSERT INTO category_aliases (category_id, language, alias_text, normalized_alias, active)
SELECT id, 'en', 'QA Fixture Alias', 'qa fixture alias 0004', 1
FROM categories WHERE slug = 'qa-fixture-0004';
```

## 3. Verify expected relationships

Each query should return the expected row(s):

```sql
SELECT b.id, b.display_name, b.slug, a.email AS owner_email,
       p.business_name AS primary_provider
FROM business_profiles b
JOIN user_accounts a ON a.id = b.owner_account_id
LEFT JOIN providers p ON p.id = b.primary_provider_id
WHERE b.slug = 'qa-fixture-business-0004';
```

```sql
SELECT br.branch_name, br.branch_code, br.is_primary, p.business_name
FROM business_branches br
JOIN business_profiles b ON b.id = br.business_id
JOIN providers p ON p.id = br.provider_id
WHERE b.slug = 'qa-fixture-business-0004';
```

```sql
SELECT m.role, m.status, a.email
FROM business_profile_members m
JOIN business_profiles b ON b.id = m.business_id
JOIN user_accounts a ON a.id = m.account_id
WHERE b.slug = 'qa-fixture-business-0004';
```

```sql
SELECT language, name FROM category_translations
WHERE category_id = (SELECT id FROM categories WHERE slug = 'qa-fixture-0004')
ORDER BY language;
```

```sql
SELECT language, alias_text, normalized_alias, active
FROM category_aliases
WHERE category_id = (SELECT id FROM categories WHERE slug = 'qa-fixture-0004');
```

Foreign-key integrity check (expected: no rows):

```sql
PRAGMA foreign_key_check;
```

## 4. Verify constraints (expected failures)

Run these only after the successful inserts above. Each must fail with a
constraint error; do not retry with altered values.

Duplicate business slug:

```sql
INSERT INTO business_profiles (display_name, slug, owner_account_id)
SELECT 'Duplicate QA Business', 'qa-fixture-business-0004', id
FROM user_accounts WHERE email = 'qa.nearestor.0004@example.invalid';
```

Duplicate provider branch mapping:

```sql
INSERT INTO business_branches (business_id, provider_id, branch_name)
SELECT id, (SELECT id FROM providers WHERE email = 'qa.nearestor.0004@example.invalid'),
       'Duplicate QA Branch'
FROM business_profiles WHERE slug = 'qa-fixture-business-0004';
```

Duplicate language/alias lookup key:

```sql
INSERT INTO category_aliases (category_id, language, alias_text, normalized_alias)
SELECT id, 'en', 'Another QA Alias', 'qa fixture alias 0004'
FROM categories WHERE slug = 'qa-fixture-0004';
```

## 5. Cleanup

Run each statement separately, in this order. Confirm the fixture rows are gone
afterwards. The cascade on business_profiles and categories removes their
dependent rows; the provider/account rows are then deleted explicitly.

```sql
DELETE FROM business_profiles WHERE slug = 'qa-fixture-business-0004';
```

```sql
DELETE FROM providers WHERE email = 'qa.nearestor.0004@example.invalid';
```

```sql
DELETE FROM categories WHERE slug = 'qa-fixture-0004';
```

```sql
DELETE FROM user_accounts WHERE email = 'qa.nearestor.0004@example.invalid';
```

Final confirmation (each should return 0):

```sql
SELECT COUNT(*) AS remaining FROM user_accounts WHERE email = 'qa.nearestor.0004@example.invalid';
```

```sql
SELECT COUNT(*) AS remaining FROM providers WHERE email = 'qa.nearestor.0004@example.invalid';
```

```sql
SELECT COUNT(*) AS remaining FROM categories WHERE slug = 'qa-fixture-0004';
```

```sql
SELECT COUNT(*) AS remaining FROM business_profiles WHERE slug = 'qa-fixture-business-0004';
```
