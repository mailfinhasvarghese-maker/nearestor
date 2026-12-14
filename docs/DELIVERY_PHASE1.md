# Nearestor Delivery — Phase 1 foundation

This phase adds the delivery domain beside the existing marketplace. It does not alter marketplace provider, booking, review, or customer data.

## Data model

- `delivery_panchayats`: state, district, optional block, Panchayat name/code, active flag.
- `delivery_partners`: delivery company contact details and lifecycle status.
- `delivery_partner_users`: links an existing Nearestor login to one delivery partner with an owner, manager, dispatcher, or delivery-person role.
- `delivery_partner_service_areas`: maps a partner to the Panchayats it serves.

The tables are created idempotently by the Worker schema bootstrap. No existing rows are migrated or rewritten.

## Access control

- Nearestor main administrators can manage the delivery foundation.
- Staff can be granted the `manage_delivery` job-role permission.
- Delivery partner accounts keep the existing authentication/session mechanism. Their delivery role and partner scope come from `delivery_partner_users`; they are not promoted to platform administrator or given access to another partner.
- `GET /api/delivery/me` returns the signed-in member's active partner and active Panchayat coverage only when the partner is active.

## Admin API

All admin routes require an authenticated main administrator or staff member with `manage_delivery`.

### Panchayats

- `GET /api/admin/delivery/panchayats`
- `POST /api/admin/delivery/panchayats` — body: `{ "state": "Kerala", "district": "Ernakulam", "block_name": "optional", "panchayat_name": "Example", "code": "optional" }`
- `PATCH /api/admin/delivery/panchayats` — body: `{ "id": 1, "active": false }`

### Delivery partners

- `GET /api/admin/delivery/partners`
- `POST /api/admin/delivery/partners` — body: `{ "company_name": "...", "contact_name": "...", "phone": "...", "email": "...", "status": "pending" }`
- `PATCH /api/admin/delivery/partners` — body requires `id`, `company_name`, `contact_name`, `phone`, `email`, and `status`.

### Partner accounts and coverage

- `POST /api/admin/delivery/partner-users` — body: `{ "partner_id": 1, "email": "...", "display_name": "...", "password": "only for a new login", "role": "owner" }`. Existing customer/provider accounts can be linked without creating another login. A new account requires a password of at least 10 characters.
- `POST /api/admin/delivery/partner-areas` — body: `{ "partner_id": 1, "panchayat_id": 1, "active": true }`. Repeating the request updates the active flag.

### Signed-in partner access

- `GET /api/delivery/me` — returns `delivery_access` with partner ID, company name, member role, and active Panchayat coverage.

## Not included in Phase 1

Partner dashboard UI, delivery-person workflow, customer booking, route calculation, distance/weight pricing, payments, notifications, OTP, and delivery tracking are later phases. No mapping or messaging provider is configured in this phase.

## Deployment note

The new tables are created when the updated Worker handles a request that runs schema initialization. Merge and deploy only after reviewing the PR. Existing production data and bindings are not changed by this code change.
