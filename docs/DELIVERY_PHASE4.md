# Nearestor Delivery — Phase 4 partner request management

This phase adds a separate request inbox for delivery partner owners, managers and dispatchers.

## Partner operations page

New page: `/delivery-operations.html`, linked from the existing `/delivery-partner.html` workspace.

The inbox shows the partner's last 100 delivery requests, including:
- Pickup and destination addresses and Panchayat names.
- Sender and recipient contact details.
- Parcel category, approximate weight and fragile flag.
- Road distance, estimated duration and quoted amount.
- Current request status and any assigned delivery person.

Available actions:
- Accept a request in the `requested` state.
- Reject a request with a mandatory reason.
- Assign or change an active delivery person after acceptance.

The existing partner workspace remains owner/manager-only. The request inbox supports owner, manager and dispatcher roles. Delivery-person accounts cannot access partner-wide requests.

## API routes

- `GET /api/delivery/requests` — partner-scoped request list and active delivery people.
- `POST /api/delivery/requests/action` — accept, reject or assign.

Every route resolves the signed-in partner membership server-side. Queries and mutations are scoped to that partner ID. Assignment validates that the selected account is an active delivery person belonging to the same partner.

## New D1 tables

- `delivery_request_assignments` stores the currently assigned delivery person for each request.
- `delivery_request_events` stores partner actions (accepted, rejected, assigned), actor and rejection note.

Tables and indexes are created idempotently during the Worker schema bootstrap. Existing delivery request rows are retained.

## Status behaviour

- New customer request: `requested`.
- Partner accepts: `accepted`.
- Partner rejects: `rejected` (reason recorded in the event log).
- Delivery person assigned: request remains `accepted`; assignment is stored separately.

Keeping assignment separate preserves the agreed delivery status flow. Pickup, out-for-delivery, delivered and OTP updates belong to later delivery-person and tracking phases.

## Not included

- Delivery-person dashboard and delivery status controls.
- Customer/partner in-app notifications.
- Automatic five-minute rejection/timeout and partner fallback.
- Customer cancellation, revised-price approval, payments or dispute workflow.

No production deployment, Cloudflare settings, secrets or production D1 data are changed by this PR.
