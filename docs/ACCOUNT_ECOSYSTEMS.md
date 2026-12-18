# Nearestor account ecosystems and delivery PWA

## Product boundary

Nearestor has two account ecosystems:

1. **Marketplace** — customer and service provider profiles share the marketplace sign-in and can be switched from the marketplace account hub.
2. **Delivery** — delivery partner, dispatcher/operations and delivery person profiles use a separate delivery sign-in and delivery-only profile switcher.

The same verified email and password may exist in both ecosystems because a delivery partner may also be a marketplace customer or provider. The browser stores the delivery session under `nearestor_delivery_token`; marketplace pages continue to use `nattukaar_token`. Signing out of one ecosystem must not silently sign out of the other.

## API boundaries

- `GET /api/account/profiles` returns marketplace profiles only.
- `POST /api/delivery/auth/login` authenticates credentials only when the account has an active delivery-partner membership and active partner.
- `GET /api/delivery/account/profiles` returns only the signed-in account's active delivery workspaces.
- Existing password reset remains account-wide: one password is shared by the same email identity across ecosystems.

The delivery endpoint currently issues a standard Nearestor session after checking active delivery membership. Delivery APIs continue to enforce membership and role authorization server-side; the separate browser token key is an account-experience boundary, not a replacement for API authorization.

## Delivery PWA foundation

- `delivery-app.webmanifest` defines the installable app identity and shortcuts.
- `delivery-sw.js` caches only the static delivery shell and offline message.
- API requests and delivery/customer data are never cached by the service worker.
- The PWA requires an HTTPS origin and browser support. Native Android/iOS packaging is a later phase.

## Rollout

This change is additive and does not require a D1 migration. Validate marketplace login/profile switching, delivery login/profile switching, cross-ecosystem sign-out isolation, password recovery, and role enforcement in the test environment before production deployment.
