# Security Audit

**Date:** 11 December 2026 · **Method:** source/config review and synthetic integration tests; not a penetration test or certification.

## Positive controls observed

- API uses Helmet, request IDs, no-store responses, a global request limiter, strict Zod schemas for core writes, and parameterized SQL queries.
- Supabase JWT verification is issuer/audience/expiry checked; staff routes require an AAL2 claim and persisted membership.
- Customer data paths set a transaction-local customer database role and subject; synthetic tests cover cross-customer cart/request/order access.
- Payment signatures use HMAC and timing-safe comparison; captures validate provider order/amount/currency/hold and deduplicate events. Refunds require a different approver.
- Service-zone availability, approved handover point, current price, minimum basket and stock are checked server-side.
- API health and private responses set `Cache-Control: no-store`. Web service now has baseline security headers; a config regression test passes.

## Findings

1. **Fixed locally:** seller-scoped order-list response previously exposed a whole mixed-order total. Regression reproduced `10000`; API now suppresses `total`/`currency` outside broad operations/admin scope. See `../testing/BUG_REPORT.md`.
2. **Open:** web CSP is not configured. A carefully tested CSP/nonce allowlist is needed for Next scripts and Razorpay Checkout; do not enable an untested policy that breaks payment UX.
3. **Open release blocker:** account deletion is request intake only; fulfillment and retention policy are absent.
4. **Verification gap:** dependency advisory request failed DNS; Gitleaks/Semgrep/ZAP and final native artifact scans were unavailable.
5. **Verification gap:** no staging PostgreSQL or production Render environment/secrets were inspected; no real provider, rate/load, or adversarial scan was performed.

## Standards used as review references

- [OWASP ASVS 5.0.0](https://asvs.owasp.org/) and [OWASP API Security Top 10 (2023)](https://owasp.org/API-Security/).
- [OWASP MASVS](https://mas.owasp.org/MASVS/) for mobile source/release checklist.
- References checked 11 December 2026. The check was source-driven and partial; no ASVS/MASVS verification level or penetration-test status is claimed.

**Decision:** REMEDIATION REQUIRED / INSUFFICIENT EVIDENCE for production.
