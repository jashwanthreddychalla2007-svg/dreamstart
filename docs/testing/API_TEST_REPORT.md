# API Test Report

## Surface inventory

- **Public/catalogue:** `GET /api/v1/health`, `/locations`, `/products`.
- **Customer/guest:** cart read/write/merge, favorites read/write, preferences read/write, support/privacy request create/list, checkout reservation, order list/detail, payment-order creation, payment verification, payment webhook.
- **Staff:** scopes, scoped order list/detail, seller group state, payment reviews, refunds, support responses, inventory list/product list/batch movements/receipt/reconciliation/quarantine, product publish/block.

## Executed evidence

Synthetic HTTP tests verify JWKS JWT issuer/audience/expiry handling, customer ownership, private cache headers, staff AAL2, seller-scoped order line/group behavior, request ownership, checkout idempotency, and the fix that suppresses a mixed parent-order total from seller-only staff. Commerce tests verify input limits, minimum basket/one-canteen rules, FEFO split holds, capture idempotency, expiry, webhook HMAC and duplicate handling.

## Not verified

No staging PostgreSQL, provider identity project, real AAL2 enrollment, request rate/load profile, payload-size fuzzing, OpenAPI contract compatibility, external webhook delivery, full endpoint authorization matrix, or DAST scan. The HTTP integration suite uses an ephemeral local JWKS server and in-memory PGlite. A loopback production-server smoke request timed out in the managed environment.

**Conclusion:** selected API controls pass synthetic integration tests; API security is not verified for production.
