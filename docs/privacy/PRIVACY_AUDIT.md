# Privacy Audit

**Date:** 11 December 2026 · **Status:** technical controls partially present; external legal review and implementation required.

## Observed technical data paths

Web customer code stores cart/favorites/theme/selected zone in browser local storage and uses an HTTP-only server session proxy for Supabase Auth when configured. API creates random guest identities, stores carts/preferences/support/privacy requests/orders/payment references in PostgreSQL, and returns subject-scoped views. Razorpay is called server-side and loaded as hosted checkout JavaScript in web. Android source stores guest token and access token with Expo SecureStore. No GPS permission is requested in the Expo config.

## Findings

- Privacy page is explicitly labeled for preview and says operator identity, grievance contacts, processor agreements, and production retention periods need approval.
- Support/export/correction/deletion requests are stored, but export/correction/deletion are not fulfilled by the code reviewed.
- Marketing and transactional preference flags exist; no notification delivery system was found.
- No SDK collection audit or compiled Android artifact review was possible.
- Render resources are configured in Singapore. Applicable cross-border, data-residency, CERT-In log-location, and processor obligations require confirmation with counsel and vendors.

Google Play User Data policy requires transparent data handling, a valid privacy policy, and account/data deletion for apps allowing account creation. See [official User Data policy](https://support.google.com/googleplay/android-developer/answer/10144311) (checked 11 December 2026). This report is not a legal compliance opinion.
