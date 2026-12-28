#!/usr/bin/env python3
"""Automated, disposable SQLite QA for Nearestor migrations 0002-0010.

Uses only Python's standard library. No live D1 database or production secrets
are accessed. The test database exists only in memory and is discarded at exit.
"""
from pathlib import Path
import re
import sqlite3
import unittest

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "migrations"


class SchemaFoundationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = sqlite3.connect(":memory:")
        cls.db.row_factory = sqlite3.Row
        cls.db.execute("PRAGMA foreign_keys = ON")
        for filename in (
            "0002_baseline_production_schema.sql",
            "0003_drop_legacy_tables.sql",
            "0003_provider_driver_onboarding.sql",
            "0004_add_business_and_category_foundation.sql",
            "0005_password_reset_tokens.sql",
            "0006_automatic_delivery_dispatch.sql",
            "0007_notifications.sql",
            "0008_customer_account_addresses.sql",
            "0009_store_provider_marketplace.sql",
            "0010_store_delivery_settlements.sql",
            "0012_legal_acceptances.sql",
        ):
            cls.db.executescript((MIGRATIONS / filename).read_text(encoding="utf-8"))

    @classmethod
    def tearDownClass(cls):
        cls.db.close()

    def test_expected_new_tables_and_indexes_exist(self):
        expected_tables = {
            "business_profiles", "business_branches",
            "business_profile_members", "category_translations",
            "legal_acceptances",
            "category_aliases", "password_reset_tokens",
            "delivery_person_presence", "delivery_person_ratings",
            "delivery_dispatch_attempts", "delivery_partner_dispatch_settings",
            "notifications", "provider_driver_onboarding",
        }
        expected_indexes = {
            "idx_business_profiles_owner",
            "idx_business_profiles_primary_provider",
            "idx_business_branches_code",
            "idx_business_branches_business",
            "idx_business_branches_provider",
            "idx_business_members_account",
            "idx_category_aliases_category",
            "idx_category_aliases_lookup", "idx_password_reset_tokens_expiry",
            "idx_delivery_presence_available", "idx_delivery_ratings_person",
            "idx_delivery_dispatch_pending", "idx_notifications_account",
            "idx_provider_driver_onboarding_status",
            "idx_password_reset_tokens_account", "idx_store_profiles_status",
            "idx_store_categories_store", "idx_store_products_store",
            "idx_store_order_intents_store", "idx_store_order_intents_customer",
            "idx_store_reviews_store", "idx_delivery_settlements_store",
            "idx_delivery_settlements_partner", "idx_delivery_settlements_person",
            "idx_delivery_settlement_events",
            "idx_legal_acceptances_account_version", "idx_legal_acceptances_policy_version",
        }
        rows = self.db.execute(
            "SELECT name, type FROM sqlite_master WHERE type IN ('table','index')"
        ).fetchall()
        actual_tables = {r["name"] for r in rows if r["type"] == "table"}
        actual_indexes = {r["name"] for r in rows if r["type"] == "index"}
        self.assertTrue(expected_tables <= actual_tables)
        self.assertTrue(expected_indexes <= actual_indexes)

    def test_existing_marketplace_records_remain_compatible(self):
        db = self.db
        db.execute(
            """INSERT INTO user_accounts
               (email, display_name, password_salt, password_hash, role, language)
               VALUES (?, ?, ?, ?, 'customer', 'en')""",
            ("qa@example.invalid", "QA Customer", "salt", "hash"),
        )
        account_id = db.execute(
            "SELECT id FROM user_accounts WHERE email=?", ("qa@example.invalid",)
        ).fetchone()["id"]
        db.execute(
            """INSERT INTO categories (name, slug, name_ml, name_hi)
               VALUES ('QA Transport', 'qa-transport', 'ഗതാഗതം', 'परिवहन')"""
        )
        category_id = db.execute(
            "SELECT id FROM categories WHERE slug='qa-transport'"
        ).fetchone()["id"]
        db.execute(
            """INSERT INTO providers
               (business_name, contact_name, phone, email, district, town,
                address, description, years_experience, status, category_id,
                is_available)
               VALUES ('QA Taxi', 'QA Contact', '0000000000', 'qa-provider@example.invalid',
                       'Ernakulam', 'Kochi', 'QA address', 'QA provider', 2,
                       'active', ?, 1)""",
            (category_id,),
        )
        provider_id = db.execute(
            "SELECT id FROM providers WHERE email='qa-provider@example.invalid'"
        ).fetchone()["id"]
        db.execute(
            """INSERT INTO user_sessions (account_id, token_hash, expires_at)
               VALUES (?, 'qa-session-hash', '2099-01-01 00:00:00')""",
            (account_id,),
        )
        db.execute(
            """INSERT INTO booking_requests
               (provider_id, customer_name, customer_phone, service_location, details)
               VALUES (?, 'QA Customer', '0000000000', 'Kochi', 'QA booking')""",
            (provider_id,),
        )
        booking_id = db.execute("SELECT last_insert_rowid()").fetchone()[0]
        db.execute(
            "UPDATE booking_requests SET provider_quote=250, status='accepted' WHERE id=?",
            (booking_id,),
        )
        db.execute(
            """INSERT INTO customer_reviews
               (provider_id, reviewer_name, rating, review_text, status, booking_request_id, customer_account_id)
               VALUES (?, 'QA Customer', 5, 'QA review', 'pending', ?, ?)""",
            (provider_id, booking_id, account_id),
        )

        # Legacy provider/category identifiers and fields remain queryable.
        result = db.execute(
            """SELECT p.id, p.business_name, c.name, c.name_ml, c.name_hi
               FROM providers p JOIN categories c ON c.id=p.category_id
               WHERE p.id=?""",
            (provider_id,),
        ).fetchone()
        self.assertEqual(result["id"], provider_id)
        self.assertEqual(result["business_name"], "QA Taxi")
        self.assertEqual(result["name_ml"], "ഗതാഗതം")
        self.assertEqual(result["name_hi"], "परिवहन")
        self.assertEqual(
            db.execute("SELECT status FROM booking_requests WHERE id=?", (booking_id,)).fetchone()[0],
            "accepted",
        )
        self.assertEqual(
            db.execute("SELECT provider_quote FROM booking_requests WHERE id=?", (booking_id,)).fetchone()[0],
            250,
        )
        self.assertEqual(
            db.execute("SELECT COUNT(*) FROM customer_reviews WHERE provider_id=?", (provider_id,)).fetchone()[0],
            1,
        )

        # Additive identity mapping points at the existing IDs; no provider is recreated.
        db.execute(
            """INSERT INTO business_profiles
               (display_name, slug, owner_account_id, primary_provider_id)
               VALUES ('QA Business', 'qa-business', ?, ?)""",
            (account_id, provider_id),
        )
        business_id = db.execute(
            "SELECT id FROM business_profiles WHERE slug='qa-business'"
        ).fetchone()[0]
        db.execute(
            """INSERT INTO business_branches
               (business_id, provider_id, branch_name, branch_code, is_primary)
               VALUES (?, ?, 'Main branch', 'MAIN', 1)""",
            (business_id, provider_id),
        )
        self.assertEqual(
            db.execute("SELECT id FROM providers WHERE email='qa-provider@example.invalid'").fetchone()[0],
            provider_id,
        )

    def test_password_reset_tokens_are_account_scoped_and_single_use_ready(self):
        db = self.db
        db.execute(
            "INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role) VALUES ('reset@example.invalid','Reset User','salt','hash','customer')"
        )
        account_id = db.execute(
            "SELECT id FROM user_accounts WHERE email='reset@example.invalid'"
        ).fetchone()[0]
        db.execute(
            """INSERT INTO password_reset_tokens (account_id,token_hash,expires_at)
               VALUES (?, 'sha256-test-token-hash', '2099-01-01 00:00:00')""",
            (account_id,),
        )
        token = db.execute(
            "SELECT account_id,token_hash FROM password_reset_tokens WHERE token_hash='sha256-test-token-hash'"
        ).fetchone()
        self.assertEqual(token["account_id"], account_id)
        self.assertEqual(token["token_hash"], "sha256-test-token-hash")
        db.execute(
            "DELETE FROM password_reset_tokens WHERE token_hash=? AND expires_at>datetime('now') RETURNING account_id",
            ("sha256-test-token-hash",),
        )
        self.assertEqual(
            db.execute("SELECT COUNT(*) FROM password_reset_tokens WHERE account_id=?", (account_id,)).fetchone()[0],
            0,
        )

    def test_business_members_translations_and_aliases(self):
        db = self.db
        db.execute(
            "INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role) VALUES ('owner@example.invalid','Owner','s','h','customer')"
        )
        account_id = db.execute(
            "SELECT id FROM user_accounts WHERE email='owner@example.invalid'"
        ).fetchone()[0]
        db.execute("INSERT INTO categories (name,slug) VALUES ('QA Category','qa-category')")
        category_id = db.execute(
            "SELECT id FROM categories WHERE slug='qa-category'"
        ).fetchone()[0]
        db.execute(
            "INSERT INTO business_profiles (display_name,slug,owner_account_id) VALUES ('QA Business','qa-members',?)",
            (account_id,),
        )
        business_id = db.execute(
            "SELECT id FROM business_profiles WHERE slug='qa-members'"
        ).fetchone()[0]
        db.execute(
            "INSERT INTO business_profile_members (business_id,account_id,role) VALUES (?,?,'owner')",
            (business_id, account_id),
        )
        db.execute(
            "INSERT INTO category_translations (category_id,language,name) VALUES (?,'ml','പരീക്ഷണ വിഭാഗം')",
            (category_id,),
        )
        db.execute(
            "INSERT INTO category_aliases (category_id,language,alias_text,normalized_alias) VALUES (?,'en','Test synonym','test synonym')",
            (category_id,),
        )
        self.assertEqual(
            db.execute("SELECT role FROM business_profile_members WHERE business_id=?", (business_id,)).fetchone()[0],
            "owner",
        )
        self.assertEqual(
            db.execute("SELECT name FROM category_translations WHERE category_id=? AND language='ml'", (category_id,)).fetchone()[0],
            "പരീക്ഷണ വിഭാഗം",
        )
        self.assertEqual(
            db.execute("SELECT category_id FROM category_aliases WHERE normalized_alias='test synonym'").fetchone()[0],
            category_id,
        )

    def test_unique_and_foreign_key_constraints(self):
        db = self.db
        db.execute(
            "INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role) VALUES ('constraints@example.invalid','QA','s','h','customer')"
        )
        account_id = db.execute(
            "SELECT id FROM user_accounts WHERE email='constraints@example.invalid'"
        ).fetchone()[0]
        db.execute(
            "INSERT INTO business_profiles (display_name,slug,owner_account_id) VALUES ('One','unique-business',?)",
            (account_id,),
        )
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute(
                "INSERT INTO business_profiles (display_name,slug,owner_account_id) VALUES ('Duplicate','unique-business',?)",
                (account_id,),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute(
                "INSERT INTO business_profile_members (business_id,account_id,role) VALUES (999999,?, 'owner')",
                (account_id,),
            )
        db.execute("INSERT INTO categories (name,slug) VALUES ('Alias Category','alias-category')")
        category_id = db.execute(
            "SELECT id FROM categories WHERE slug='alias-category'"
        ).fetchone()[0]
        db.execute(
            "INSERT INTO category_aliases (category_id,language,alias_text,normalized_alias) VALUES (?,'en','Alias','same alias')",
            (category_id,),
        )
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute(
                "INSERT INTO category_aliases (category_id,language,alias_text,normalized_alias) VALUES (?,'en','Duplicate','same alias')",
                (category_id,),
            )

    def test_migration_0004_is_repeat_safe(self):
        self.db.executescript(
            (MIGRATIONS / "0004_add_business_and_category_foundation.sql").read_text(encoding="utf-8")
        )
        self.assertEqual(
            self.db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='business_profiles'").fetchone()[0],
            1,
        )

    def test_foreign_key_integrity(self):
        self.assertEqual(self.db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_dispatch_offer_acceptance_is_fresh_and_still_assigned(self):
        db = sqlite3.connect(":memory:")
        db.executescript("""
            CREATE TABLE delivery_requests (id INTEGER PRIMARY KEY, status TEXT NOT NULL);
            CREATE TABLE delivery_request_assignments (
                request_id INTEGER NOT NULL, delivery_person_account_id INTEGER NOT NULL,
                PRIMARY KEY(request_id)
            );
            CREATE TABLE delivery_dispatch_attempts (
                request_id INTEGER NOT NULL, delivery_person_account_id INTEGER NOT NULL,
                status TEXT NOT NULL, offered_at TEXT NOT NULL, responded_at TEXT
            );
            INSERT INTO delivery_requests VALUES (1, 'accepted'), (2, 'accepted'), (3, 'cancelled');
            INSERT INTO delivery_request_assignments VALUES (1, 10), (2, 20), (3, 30);
            INSERT INTO delivery_dispatch_attempts VALUES
                (1, 10, 'offered', datetime('now'), NULL),
                (2, 20, 'offered', datetime('now','-3 minutes'), NULL),
                (3, 30, 'offered', datetime('now'), NULL);
        """)
        update = """UPDATE delivery_dispatch_attempts
            SET status='accepted', responded_at=CURRENT_TIMESTAMP
            WHERE request_id=? AND delivery_person_account_id=? AND status='offered'
              AND offered_at>datetime('now','-2 minutes')
              AND EXISTS (
                SELECT 1 FROM delivery_request_assignments ass
                JOIN delivery_requests r ON r.id=ass.request_id
                WHERE ass.request_id=delivery_dispatch_attempts.request_id
                  AND ass.delivery_person_account_id=delivery_dispatch_attempts.delivery_person_account_id
                  AND r.status='accepted'
              )"""
        self.assertEqual(db.execute(update, (1, 10)).rowcount, 1)
        self.assertEqual(db.execute(update, (2, 20)).rowcount, 0)
        self.assertEqual(db.execute(update, (3, 30)).rowcount, 0)
        self.assertEqual(
            db.execute("SELECT status FROM delivery_dispatch_attempts WHERE request_id=1").fetchone()[0],
            "accepted",
        )
        self.assertEqual(
            db.execute("SELECT status FROM delivery_dispatch_attempts WHERE request_id=2").fetchone()[0],
            "offered",
        )
        db.close()

    def test_delivery_notifications_cover_request_status_assignment_and_missed_offer(self):
        db = self.db
        accounts = []
        for email, name in (
            ("qa-delivery-customer@example.invalid", "QA Delivery Customer"),
            ("qa-delivery-owner@example.invalid", "QA Delivery Owner"),
            ("qa-delivery-person@example.invalid", "QA Delivery Person"),
        ):
            db.execute(
                """INSERT INTO user_accounts
                   (email, display_name, password_salt, password_hash, role, language)
                   VALUES (?, ?, 'salt', 'hash', 'customer', 'en')""",
                (email, name),
            )
            accounts.append(db.execute(
                "SELECT id FROM user_accounts WHERE email=?", (email,)
            ).fetchone()[0])
        customer_id, owner_id, person_id = accounts

        db.execute(
            """INSERT INTO delivery_panchayats (district, panchayat_name, code)
               VALUES ('QA District', 'QA Delivery Panchayat', 'QA-DELIVERY-0007')"""
        )
        panchayat_id = db.execute(
            "SELECT id FROM delivery_panchayats WHERE code='QA-DELIVERY-0007'"
        ).fetchone()[0]
        db.execute(
            """INSERT INTO delivery_partners (company_name, contact_name, phone, email, status)
               VALUES ('QA Delivery Partner', 'QA Owner', '0000000000',
                       'qa-delivery-partner@example.invalid', 'active')"""
        )
        partner_id = db.execute(
            "SELECT id FROM delivery_partners WHERE email='qa-delivery-partner@example.invalid'"
        ).fetchone()[0]
        db.executemany(
            """INSERT INTO delivery_partner_users (partner_id, account_id, role, status)
               VALUES (?, ?, ?, 'active')""",
            ((partner_id, owner_id, "owner"), (partner_id, person_id, "delivery_person")),
        )
        db.execute(
            """INSERT INTO delivery_person_profiles (partner_id, account_id, phone, active)
               VALUES (?, ?, '0000000000', 1)""",
            (partner_id, person_id),
        )
        db.execute(
            """INSERT INTO delivery_requests
               (customer_account_id, partner_id, pickup_address, pickup_lat, pickup_lng,
                pickup_panchayat_id, dropoff_address, dropoff_lat, dropoff_lng,
                dropoff_panchayat_id, sender_name, sender_phone, recipient_name,
                recipient_phone, parcel_category, weight_kg, road_distance_km,
                estimated_minutes, quoted_fee_inr)
               VALUES (?, ?, 'Pickup', 9.9, 76.4, ?, 'Dropoff', 9.91, 76.41, ?,
                       'Sender', '0000000000', 'Recipient', '0000000000',
                       'Parcel', 1, 2, 5, 30)""",
            (customer_id, partner_id, panchayat_id, panchayat_id),
        )
        request_id = db.execute("SELECT last_insert_rowid()").fetchone()[0]

        self.assertEqual(
            db.execute(
                "SELECT COUNT(*) FROM notifications WHERE account_id=? AND kind='delivery_new' AND ref_id=?",
                (owner_id, request_id),
            ).fetchone()[0],
            1,
        )

        db.execute("UPDATE delivery_requests SET status='accepted' WHERE id=?", (request_id,))
        self.assertEqual(
            db.execute(
                "SELECT COUNT(*) FROM notifications WHERE account_id=? AND kind='delivery_status' AND ref_id=?",
                (customer_id, request_id),
            ).fetchone()[0],
            1,
        )

        db.execute(
            """INSERT INTO delivery_request_assignments
               (request_id, partner_id, delivery_person_account_id, assigned_by_account_id)
               VALUES (?, ?, ?, ?)""",
            (request_id, partner_id, person_id, owner_id),
        )
        self.assertEqual(
            db.execute(
                "SELECT COUNT(*) FROM notifications WHERE account_id=? AND kind='delivery_assigned' AND ref_id=?",
                (person_id, request_id),
            ).fetchone()[0],
            1,
        )

        db.execute(
            """INSERT INTO delivery_dispatch_attempts
               (request_id, partner_id, delivery_person_account_id, status, offered_at)
               VALUES (?, ?, ?, 'offered', CURRENT_TIMESTAMP)""",
            (request_id, partner_id, person_id),
        )
        db.execute(
            """UPDATE delivery_dispatch_attempts SET status='expired', responded_at=CURRENT_TIMESTAMP
               WHERE request_id=? AND delivery_person_account_id=?""",
            (request_id, person_id),
        )
        self.assertEqual(
            db.execute(
                "SELECT COUNT(*) FROM notifications WHERE account_id=? AND kind='offer_missed' AND ref_id=?",
                (owner_id, request_id),
            ).fetchone()[0],
            1,
        )
        self.assertEqual(
            db.execute(
                "SELECT COUNT(*) FROM notifications WHERE account_id=? AND kind='offer_missed' AND ref_id=?",
                (person_id, request_id),
            ).fetchone()[0],
            1,
        )

    def test_store_provider_and_settlement_schema_is_complete(self):
        db = self.db
        columns = {
            row["name"] for row in db.execute("PRAGMA table_info(store_profiles)")
        }
        self.assertTrue({
            "upi_id", "upi_qr_image_key", "upi_enabled", "upi_verified",
            "cod_enabled", "cod_collection_mode",
        } <= columns)
        order_columns = {
            row["name"] for row in db.execute("PRAGMA table_info(store_order_intents)")
        }
        self.assertTrue({
            "agreed_product_total_inr", "product_payment_method",
            "product_payment_status", "product_payment_utr",
            "product_payment_confirmed_by", "delivery_charge_payer",
            "delivery_fee_inr", "delivery_request_id",
        } <= order_columns)
        settlement_columns = {
            row["name"] for row in db.execute("PRAGMA table_info(delivery_settlements)")
        }
        self.assertTrue({
            "delivery_request_id", "store_order_id", "store_id", "partner_id",
            "product_total_inr", "delivery_fee_inr", "delivery_person_payout_inr",
            "delivery_partner_due_inr", "nearestor_commission_inr",
            "settlement_status", "delivery_person_paid_at",
        } <= settlement_columns)
        self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_legal_acceptances_are_account_scoped_versioned_and_idempotent(self):
        db = self.db
        db.execute(
            "INSERT INTO user_accounts (email,display_name,password_salt,password_hash,role) VALUES ('legal-qa@example.invalid','Legal QA','s','h','customer')"
        )
        account_id = db.execute(
            "SELECT id FROM user_accounts WHERE email='legal-qa@example.invalid'"
        ).fetchone()[0]
        insert = """INSERT INTO legal_acceptances
            (account_id,policy_key,policy_version,account_role,ip_address,user_agent)
            VALUES (?, 'terms', '2026-12-28', 'customer', '127.0.0.1', 'QA')
            ON CONFLICT(account_id,policy_key,policy_version) DO NOTHING"""
        db.execute(insert, (account_id,))
        db.execute(insert, (account_id,))
        self.assertEqual(
            db.execute("SELECT COUNT(*) FROM legal_acceptances WHERE account_id=?", (account_id,)).fetchone()[0],
            1,
        )
        db.execute(
            """INSERT INTO legal_acceptances
               (account_id,policy_key,policy_version,account_role)
               VALUES (?, 'terms', '2027-01-01', 'customer')""",
            (account_id,),
        )
        self.assertEqual(
            db.execute("SELECT COUNT(*) FROM legal_acceptances WHERE account_id=? AND policy_key='terms'", (account_id,)).fetchone()[0],
            2,
        )
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute(
                """INSERT INTO legal_acceptances
                   (account_id,policy_key,policy_version,account_role)
                   VALUES (999999, 'terms', '2026-12-28', 'customer')"""
            )

    def test_worker_has_no_request_time_schema_bootstrap(self):
        worker = (ROOT / "worker.js").read_text(encoding="utf-8")
        forbidden = (
            r"\bensureSchema\s*\(",
            r"\brunSchema\s*\(",
        )
        for pattern in forbidden:
            self.assertIsNone(re.search(pattern, worker, re.IGNORECASE), pattern)

        # PRAGMA table_info is permitted only in the authenticated admin
        # inspection route; it is not a request-time schema bootstrap.
        inspection = worker.find('if (path === "/api/admin/schema"')
        self.assertGreaterEqual(inspection, 0)
        protected_route = worker[inspection:inspection + 1800]
        self.assertIn("isAdminKey(request, env)", protected_route)
        self.assertIn("PRAGMA table_info", protected_route)


if __name__ == "__main__":
    unittest.main(verbosity=2)
