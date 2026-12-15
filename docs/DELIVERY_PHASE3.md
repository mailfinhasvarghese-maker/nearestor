# Nearestor Delivery — Phase 3 customer booking and routing

This phase adds the customer-facing pickup/drop-off request flow and server-side routing/price estimates. It builds on the Panchayat and partner configuration from Phases 1–2.

## Customer page

New page: `/delivery.html`, linked from the Nearestor homepage.

Customers can:
- Search pickup and destination addresses using the Geoapify Address Autocomplete API.
- Place or adjust both locations on a Leaflet map.
- Select the pickup and destination Panchayats from the active Nearestor coverage list.
- Choose parcel category, approximate weight and fragile status.
- Enter separate sender and recipient names and mobile numbers.
- Request road-distance quotes from eligible delivery partners and choose one.
- Submit a delivery request using their existing Nearestor login.

The page reuses the existing `nattukaar_token` browser session. It does not create a second authentication system.

## Routing and partner eligibility

- Address autocomplete is proxied through the Worker; the Geoapify key is never sent to the browser.
- Road distance and estimated drive time are calculated server-side through the current Geoapify Routing API.
- A partner is eligible only when active and assigned to both selected Panchayats.
- Quotes apply the partner's configured distance band, included parcel weight and extra-per-kilogram fee.
- Parcel maximum weight, accepted categories, fragile acceptance and today's operating hours are checked when those settings exist.
- Quotes are sorted by price. The customer chooses the partner; Nearestor does not silently choose or book one.
- The booking endpoint recalculates route and eligibility before saving, rather than trusting a price or partner ID supplied by the browser.

## New API routes

- `GET /api/delivery/areas` — public active Panchayat list.
- `GET /api/delivery/geocode?q=...` — rate-limited server-side address autocomplete.
- `POST /api/delivery/quotes` — road route, eligible partners and estimated prices.
- `POST /api/delivery/requests` — authenticated request creation and server-side quote revalidation.

## New D1 table

- `delivery_requests` stores customer, selected partner, pickup/drop-off addresses and coordinates, Panchayat IDs, sender/recipient contacts, parcel details, road distance, estimated duration, quoted fee and initial `requested` status.

The table is created idempotently by the existing Worker schema bootstrap. Existing marketplace tables and records are not rewritten.

## Required Cloudflare configuration

Add a Worker **secret** named `GEOAPIFY_API_KEY` containing the API key copied from your Geoapify project dashboard. Do not put the key in Pages variables, HTML, JavaScript, GitHub files or chat messages.

The Worker uses the Geoapify API base `https://api.geoapify.com` and these endpoints:
- `/v1/geocode/autocomplete` (filtered to India)
- `/v1/routing` (driving mode, metric units)

If the secret is absent, the booking page can load active Panchayats, but address search and route quotes return a configuration message.

## Important limits in this phase

- A saved request is not yet a confirmed delivery. Partner request inbox, accept/reject, dispatch assignment, delivery-person dashboard, status tracking, OTP completion and in-app notifications are later phases.
- No payment is collected in this phase.
- Pickup scheduling is not included yet; quotes are for the current operating window.
- Panchayat selection is explicit in the form. The user must choose the correct Panchayat for each map pin; map reverse-geocoding does not reliably identify Kerala Gram Panchayat boundaries.
- The partner's configured hours are checked against current India time; partners without saved hours are not restricted by an hours record.
- The public OSM tile service and Geoapify API have usage policies and quotas. This implementation does not promise unlimited free usage.

## Validation checklist

Before production use:
1. Create a Geoapify project and add its API key as the `GEOAPIFY_API_KEY` Worker secret in Cloudflare.
2. Populate and activate Panchayats in Nearestor Admin.
3. Activate delivery partners, assign their Panchayat areas, and configure hours, parcel rules and pricing.
4. Test address search, road distance, quote eligibility, weight/fragile exclusions and request creation in a preview environment.
5. Confirm the Worker schema bootstrap creates `delivery_requests` successfully in the target D1 database.

No production secrets, Cloudflare settings, D1 records, DNS or deployment configuration are changed by this PR.
