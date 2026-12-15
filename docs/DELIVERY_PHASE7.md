# Phase 7: Shops and restaurants as delivery pickup locations

## Marketplace category
- Adds a main provider category: Shops & Restaurants.
- Adds Grocery Stores, Supermarkets, Restaurants, Cafés, Bakeries and Other Shops as subcategories.
- Category and subcategory records are inserted idempotently by the Worker schema initializer.
- Existing provider registration and admin category management automatically consume the shared categories table.

## Delivery pickup selector
- Adds a pickup-type selector: Enter an address or Choose a shop or restaurant.
- Business search returns only active/approved providers in the Shops & Restaurants category.
- Search results require a saved business address and latitude/longitude; businesses without a verified map location are not offered as pickup choices.
- Selecting a business fills its saved address, business name, locality, coordinates and map pin.
- If the provider's town exactly matches an active delivery Panchayat in the same district, the Panchayat is preselected. Otherwise the customer must choose the correct Panchayat.
- Customers can still adjust the map pin and complete the required pickup details.

## API
- `GET /api/delivery/businesses?q=<search>`
- Rate limited by client IP.
- Returns only public business/location fields required for pickup selection; no private account data is returned.

## Notes
- No payment or automatic merchant order integration is introduced.
- Shop/restaurant owners must register as Nearestor providers and be approved before appearing.
- Existing delivery partner eligibility, quote, booking and tracking flows remain unchanged.
