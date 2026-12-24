-- In-app notifications. Rows are written by triggers, so every code path that
-- changes a record notifies the right people. Additive: no existing table changes.
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  ref_id INTEGER,
  status TEXT,
  link TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_notifications_account ON notifications(account_id,id DESC);

CREATE TRIGGER IF NOT EXISTS n_booking_new AFTER INSERT ON booking_requests
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'booking_new',NEW.id,NULL,'/provider-dashboard.html' FROM (SELECT id FROM user_accounts WHERE provider_id=NEW.provider_id) WHERE id IS NOT NULL;
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'booking_new',NEW.id,NULL,'/admin-dashboard.html' FROM (SELECT s.account_id AS id FROM staff_access s LEFT JOIN job_roles j ON j.id=s.job_role_id WHERE s.is_main_admin=1 OR j.permissions_json LIKE '%"view_bookings"%') WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_booking_status AFTER UPDATE OF status ON booking_requests
WHEN OLD.status IS NOT NEW.status
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'booking_status',NEW.id,NEW.status,'/orders.html' FROM (SELECT NEW.customer_account_id AS id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_booking_cancel AFTER UPDATE OF status ON booking_requests
WHEN OLD.status IS NOT NEW.status AND NEW.status='cancelled'
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'booking_status',NEW.id,NEW.status,'/provider-dashboard.html' FROM (SELECT id FROM user_accounts WHERE provider_id=NEW.provider_id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_booking_quote AFTER UPDATE OF provider_quote,provider_quote_note ON booking_requests
WHEN OLD.provider_quote IS NOT NEW.provider_quote OR OLD.provider_quote_note IS NOT NEW.provider_quote_note
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'booking_quote',NEW.id,NULL,'/orders.html' FROM (SELECT NEW.customer_account_id AS id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_booking_counter AFTER UPDATE OF customer_counter_offer,customer_counter_note ON booking_requests
WHEN OLD.customer_counter_offer IS NOT NEW.customer_counter_offer OR OLD.customer_counter_note IS NOT NEW.customer_counter_note
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'booking_counter',NEW.id,NULL,'/provider-dashboard.html' FROM (SELECT id FROM user_accounts WHERE provider_id=NEW.provider_id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_lead_new AFTER INSERT ON service_request_recipients
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'lead_new',NEW.request_id,NULL,'/provider-dashboard.html' FROM (SELECT id FROM user_accounts WHERE provider_id=NEW.provider_id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_lead_response AFTER UPDATE OF response_at ON service_request_recipients
WHEN NEW.response_at IS NOT NULL
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'lead_response',NEW.request_id,NEW.status,'/orders.html' FROM (SELECT customer_account_id AS id FROM service_requests WHERE id=NEW.request_id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_lead_selected AFTER UPDATE OF selected_provider_id ON service_requests
WHEN OLD.selected_provider_id IS NOT NEW.selected_provider_id
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'lead_selected',NEW.id,NULL,'/provider-dashboard.html' FROM (SELECT id FROM user_accounts WHERE provider_id=NEW.selected_provider_id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_review_new AFTER INSERT ON customer_reviews
WHEN NEW.status='pending'
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'review_pending',NEW.id,NULL,'/admin.html' FROM (SELECT s.account_id AS id FROM staff_access s LEFT JOIN job_roles j ON j.id=s.job_role_id WHERE s.is_main_admin=1 OR j.permissions_json LIKE '%"moderate_reviews"%') WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_review_status AFTER UPDATE OF status ON customer_reviews
WHEN OLD.status IS NOT NEW.status
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'review_decided',NEW.id,NEW.status,'/orders.html' FROM (SELECT NEW.customer_account_id AS id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_review_published AFTER UPDATE OF status ON customer_reviews
WHEN OLD.status IS NOT NEW.status AND NEW.status='approved'
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'review_published',NEW.id,NULL,'/provider-dashboard.html' FROM (SELECT id FROM user_accounts WHERE provider_id=NEW.provider_id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_review_reply AFTER UPDATE OF provider_reply ON customer_reviews
WHEN OLD.provider_reply IS NOT NEW.provider_reply
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'review_reply',NEW.id,NULL,'/orders.html' FROM (SELECT NEW.customer_account_id AS id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_provider_new AFTER INSERT ON providers
WHEN NEW.status='pending'
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'provider_pending',NEW.id,NULL,'/admin-dashboard.html' FROM (SELECT s.account_id AS id FROM staff_access s LEFT JOIN job_roles j ON j.id=s.job_role_id WHERE s.is_main_admin=1 OR j.permissions_json LIKE '%"review_providers"%') WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_provider_status AFTER UPDATE OF status ON providers
WHEN OLD.status IS NOT NEW.status
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'provider_status',NEW.id,NEW.status,'/provider-dashboard.html' FROM (SELECT id FROM user_accounts WHERE provider_id=NEW.id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_driver_submit_ins AFTER INSERT ON provider_driver_onboarding
WHEN NEW.status='submitted'
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'driver_submitted',NEW.provider_id,NULL,'/admin-dashboard.html' FROM (SELECT s.account_id AS id FROM staff_access s LEFT JOIN job_roles j ON j.id=s.job_role_id WHERE s.is_main_admin=1 OR j.permissions_json LIKE '%"review_providers"%') WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_driver_submit_upd AFTER UPDATE OF status ON provider_driver_onboarding
WHEN OLD.status IS NOT NEW.status AND NEW.status='submitted'
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'driver_submitted',NEW.provider_id,NULL,'/admin-dashboard.html' FROM (SELECT s.account_id AS id FROM staff_access s LEFT JOIN job_roles j ON j.id=s.job_role_id WHERE s.is_main_admin=1 OR j.permissions_json LIKE '%"review_providers"%') WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_driver_decided AFTER UPDATE OF status ON provider_driver_onboarding
WHEN OLD.status IS NOT NEW.status AND NEW.status IN ('verified','rejected','under_review')
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'driver_status',NEW.provider_id,NEW.status,'/provider-dashboard.html' FROM (SELECT id FROM user_accounts WHERE provider_id=NEW.provider_id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_delivery_new AFTER INSERT ON delivery_requests
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'delivery_new',NEW.id,NULL,'/delivery-operations.html' FROM (SELECT account_id AS id FROM delivery_partner_users WHERE partner_id=NEW.partner_id AND status='active' AND role IN ('owner','manager','dispatcher')) WHERE id IS NOT NULL;
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'delivery_new',NEW.id,NULL,'/delivery-admin.html' FROM (SELECT s.account_id AS id FROM staff_access s LEFT JOIN job_roles j ON j.id=s.job_role_id WHERE s.is_main_admin=1 OR j.permissions_json LIKE '%"manage_delivery"%') WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_delivery_status AFTER UPDATE OF status ON delivery_requests
WHEN OLD.status IS NOT NEW.status
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'delivery_status',NEW.id,NEW.status,'/my-deliveries.html' FROM (SELECT NEW.customer_account_id AS id) WHERE id IS NOT NULL;
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'delivery_status',NEW.id,NEW.status,'/delivery-operations.html' FROM (SELECT account_id AS id FROM delivery_partner_users WHERE partner_id=NEW.partner_id AND status='active' AND role IN ('owner','manager','dispatcher')) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_delivery_cancel AFTER UPDATE OF status ON delivery_requests
WHEN OLD.status IS NOT NEW.status AND NEW.status='cancelled'
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'delivery_status',NEW.id,NEW.status,'/delivery-person.html' FROM (SELECT delivery_person_account_id AS id FROM delivery_request_assignments WHERE request_id=NEW.id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_assign_ins AFTER INSERT ON delivery_request_assignments
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'delivery_assigned',NEW.request_id,NULL,'/delivery-person.html' FROM (SELECT NEW.delivery_person_account_id AS id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_assign_upd AFTER UPDATE OF delivery_person_account_id ON delivery_request_assignments
WHEN OLD.delivery_person_account_id IS NOT NEW.delivery_person_account_id
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'delivery_assigned',NEW.request_id,NULL,'/delivery-person.html' FROM (SELECT NEW.delivery_person_account_id AS id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_offer_missed AFTER UPDATE OF status ON delivery_dispatch_attempts
WHEN OLD.status IS NOT NEW.status AND NEW.status IN ('declined','expired')
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'offer_missed',NEW.request_id,NEW.status,'/delivery-operations.html' FROM (SELECT account_id AS id FROM delivery_partner_users WHERE partner_id=NEW.partner_id AND status='active' AND role IN ('owner','manager','dispatcher')) WHERE id IS NOT NULL;
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'offer_missed',NEW.request_id,NEW.status,'/delivery-person.html' FROM (SELECT NEW.delivery_person_account_id AS id) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_partner_status AFTER UPDATE OF status ON delivery_partners
WHEN OLD.status IS NOT NEW.status
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'partner_status',NEW.id,NEW.status,'/delivery-partner.html' FROM (SELECT account_id AS id FROM delivery_partner_users WHERE partner_id=NEW.id AND status='active' AND role IN ('owner','manager','dispatcher')) WHERE id IS NOT NULL;
END;

CREATE TRIGGER IF NOT EXISTS n_team_added AFTER INSERT ON delivery_partner_users
BEGIN
  INSERT INTO notifications(account_id,kind,ref_id,status,link) SELECT id,'team_added',NEW.partner_id,NEW.role,'/delivery-account-switch.html' FROM (SELECT NEW.account_id AS id) WHERE id IS NOT NULL;
END;
