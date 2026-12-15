# Delivery Phase 5 — Delivery Person Status and OTP Confirmation

## Included
- Delivery-person-only assigned request API and workspace at `/delivery-person.html`.
- Status transitions: Accepted → Pickup completed → Out for delivery → Delivered.
- Customer tracking page at `/my-deliveries.html`, linked from the booking page.
- Out-for-delivery creates a six-digit recipient OTP with a 12-hour expiry.
- OTP is encrypted at rest using a key derived from the existing Worker `ADMIN_API_KEY`; a salted, peppered SHA-256 digest is used for verification.
- Sender's authenticated account can view the OTP on My Deliveries and share it with the recipient.
- Delivery-person UI accepts the OTP; server verifies it before marking Delivered.
- Maximum five incorrect attempts. OTP is removed after successful verification.
- Delivery-person APIs scope reads and writes to active delivery-person membership and the specific assigned request.
- Status changes are logged in `delivery_request_events`.

## Routes
- `GET /api/delivery/person/requests`
- `POST /api/delivery/person/status`
- `GET /api/delivery/my-requests`

## Notes
- No SMS or WhatsApp service is used. The sender shares the code with the recipient.
- The customer OTP endpoint only returns the code to the authenticated account that created the delivery.
- This PR does not deploy the Worker or change Cloudflare secrets/settings.
- Review the Worker migration and run the existing project checks before merging. Do not deploy until the required `ADMIN_API_KEY` Worker secret is present.


# Delivery Phase 6 — Customer Access, Detailed Addresses and 30-Day Sessions

## Included
- Delivery booking workspace is hidden until a valid Nearestor customer or provider account is signed in.
- Guests are sent to the existing Nearestor sign-in / registration flow and returned to the delivery page after successful authentication.
- The same existing `user_accounts` identity is used; no delivery-only customer registration or account table is introduced.
- Pickup and drop-off forms collect house/building/apartment name and locality as required fields, plus optional floor, flat/room number and landmark.
- The selected Geoapify address and the detailed customer-entered address are combined and stored in the existing delivery address fields. Existing map coordinates continue to preserve the exact selected or manually adjusted pin.
- Delivery quote calculation now requires a valid signed-in customer/provider session; request creation remains server-authenticated.
- New sessions last 30 days. Each authenticated API request renews the expiry to 30 days from the latest activity, so active customers remain signed in across Nearestor services.

## Authentication notes
- This extends the existing Nearestor account and bearer-token session model.
- It does not add a separate delivery registration, change Google sign-in, or modify account roles.
- Existing sessions retain their original expiry; the 30-day renewal applies to sessions issued by this version and to valid sessions when used.
- Logout continues to revoke the current session.

## Data and deployment
- No new D1 tables or destructive migrations are required.
- Existing delivery request address columns store the complete formatted pickup/drop-off address.
- No Cloudflare secrets, production settings, DNS, or deployment are changed by this pull request.
