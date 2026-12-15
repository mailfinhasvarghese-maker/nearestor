# Delivery Phase 6 — Customer Access, Detailed Addresses and 30-Day Sessions

## Included
- Delivery booking workspace is hidden until a valid Nearestor customer or provider account is signed in.
- Guests are sent to the existing Nearestor sign-in / registration flow and returned to the delivery page after successful authentication.
- The same existing `user_accounts` identity is used; no delivery-only customer registration or account table is introduced.
- Pickup and drop-off forms collect house/building/apartment name and locality as required fields, plus optional floor, flat/room number and landmark.
- The selected Geoapify address and the detailed customer-entered address are combined and stored in the existing delivery address fields. Existing map coordinates preserve the exact selected or manually adjusted pin.
- Delivery quote calculation requires a valid signed-in customer/provider session; request creation remains server-authenticated.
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
