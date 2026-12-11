# Regression Test Report

**Result:** 13/13 automated cases pass after fixes. One additional static acceptance check fails for deletion fulfillment; it is a known release blocker, not hidden by the passing suite.

| Regression | Original defect | Test protection | Result |
|---|---|---|---|
| Seller privacy in mixed order list | Parent order total visible to seller-only AAL2 member | `tests/integration/http.test.mjs` asserts seller response has null total/currency while detail remains seller-filtered | Pass after fix; reproduced before fix |
| Web hardening policy | Next web config did not set baseline security headers | `tests/unit/security-headers.test.mjs` checks directives and production-only HSTS | Pass |
| Existing commerce behavior | Reservation, FEFO, capture idempotency, expiry/late capture, webhook signature, minimum basket, one-canteen rule | `tests/integration/commerce-lifecycle.test.mjs` | Pass |
| Existing data isolation | Customer RLS, JWT issuer/audience, staff MFA and request ownership | `tests/integration/foundation.test.mjs`, `http.test.mjs` | Pass in in-memory PGlite/mock JWKS only |
| Theme contrast | Selected color token pairs | `tests/unit/theme.test.mjs` | Pass; not a visual/accessibility certification |

**Not covered:** multiple-connection stock race, hosted PostgreSQL behavior, external identity/payment providers, browser layouts, PWA offline, mobile device, performance, and restore. See `TEST_CASES.md`.
