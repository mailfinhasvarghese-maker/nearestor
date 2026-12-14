# Nearestor Delivery — Phase 2 partner workspace

This phase adds a partner-facing workspace for delivery companies. It is additive to the marketplace and Phase 1 delivery foundation.

## Partner workspace

New page: `/delivery-partner.html`

A signed-in delivery partner owner or manager can:
- Update the delivery company's name, contact person, phone and business email.
- Add or deactivate Panchayat service areas from the active Panchayat list.
- Set seven-day operating hours, including closed days.
- Configure non-overlapping road-distance price bands, included weight and additional per-kilogram rates (INR).
- Set parcel weight and dimension limits, accepted categories, prohibited items, fragile-item acceptance and special handling notes.
- Set cancellation fees for the request, accepted, assigned, picked-up and out-for-delivery stages, plus company terms.
- Add and disable partner team accounts. Owners can add managers, dispatchers and delivery people; managers can add dispatchers and delivery people.

The Nearestor Account panel shows the workspace link only to partner owners and managers.

## New D1 tables

- `delivery_partner_hours`: one row per partner and weekday.
- `delivery_partner_pricing`: partner-specific distance/weight pricing bands.
- `delivery_partner_parcel_rules`: parcel limits and accepted/prohibited item rules.
- `delivery_partner_policies`: cancellation fees and partner terms.
- `delivery_person_profiles`: delivery-person phone and active status, linked to the partner membership.

Tables are created idempotently by the Worker schema bootstrap. No existing marketplace tables or records are rewritten.

## Partner API

All routes use the existing Nearestor bearer session and derive the partner ID from the authenticated membership. Clients cannot submit a partner ID to read or write another partner's settings.

- `GET /api/delivery/workspace` — partner profile, team, Panchayat coverage, hours, pricing, parcel rules and policies. Owner/manager only.
- `PATCH /api/delivery/profile` — update company contact details. Owner/manager only.
- `POST /api/delivery/team` — add a manager, dispatcher or delivery person. Owners can add all three; managers can add dispatchers and delivery people. Existing Nearestor accounts can be linked by email; new logins require a password of at least 10 characters.
- `PATCH /api/delivery/team` — activate or disable a team member. Owner/manager only; owner membership cannot be disabled through this route.
- `POST /api/delivery/service-areas` — activate/deactivate the partner's Panchayat coverage. Owner/manager only.
- `PUT /api/delivery/hours` — save seven weekday schedules. Owner/manager only.
- `PUT /api/delivery/pricing` — replace the partner's distance/weight pricing bands. Bands cannot overlap. Owner/manager only.
- `PUT /api/delivery/parcel-rules` — save parcel restrictions. Owner/manager only.
- `PUT /api/delivery/policies` — save cancellation fees and terms. Owner/manager only.

Delivery-person accounts are deliberately excluded from this settings workspace. Their assigned-delivery dashboard and dispatcher operations will be implemented in a later phase.

## Validation performed

- Worker JavaScript syntax check.
- Partner page JavaScript syntax check.
- All inline scripts in the existing Nearestor homepage syntax-checked.
- New D1 table definitions and foreign-key relationships executed against SQLite with foreign-key enforcement enabled.

## Not included

No customer delivery booking, map routing, payment collection, live GPS, delivery status updates, OTP verification, or notifications are included in this phase. No Cloudflare production settings, D1 production data, DNS, secrets or deployment settings are changed by this PR. Review and test in a preview environment before merging.
