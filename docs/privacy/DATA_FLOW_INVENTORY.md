# Data Flow Inventory

| Data | Source and purpose | Destination / access | State and open decision |
|---|---|---|---|
| Email/password and auth tokens | Web sign-in/register/recovery | Supabase Auth; web stores access/refresh in HTTP-only SameSite cookies | Provider not configured locally; confirm email verification, rate limits, MFA and retention |
| Guest session token | Browser/API creates random 256-bit token | HTTP-only `nb_guest`; Android token held in Expo SecureStore | No customer identity; expiry 7 days; rotation/deletion behavior needs test |
| Cart, favorites, theme, zone | Customer shopping/preference actions | Browser localStorage plus API Postgres rows; Android API and SecureStore for guest credential | Customer RLS tested synthetically; local browser data cleanup on logout/deletion not verified |
| Product/order/stock | Catalogue and checkout | Postgres, seller-scoped staff projections, customer order projection | Synthetic preview only; actual tax/retention and fulfillment roles pending |
| Support/privacy request message | Customer form | Postgres request row; staff queue in zone | No attachments; fulfillment and retention policy absent |
| Payment order/payment/refund IDs and amounts | Provider transaction | Razorpay and Postgres payment/refund event records; scoped finance views | No PAN/CVV collection observed; provider/account scope and PCI assessment pending |
| Network/service logs | Runtime/platform | Render service logs and API request IDs | Retention, access, export and India storage location not verified |
| Push token, precise GPS, contacts | No collection shown in inspected app source | None observed | Verify all transitive SDKs and final binary before Data safety declaration |

This is a source-derived inventory, not a network-capture or vendor-contract audit. No real account data was used.
