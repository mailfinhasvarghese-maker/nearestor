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

