# Database Test Report

**Target schema:** PostgreSQL migrations `001_foundation.sql` through `003_commerce_lifecycle.sql`. **Test engine:** isolated PGlite in memory, not the Render database.

## Passed synthetic checks

- Migrations and fixture install can be repeated; the real BH13 proposal remains closed and synthetic records are visibly identified.
- Customer role row policies protect carts, preferences, requests, orders and related order projections; integration tests verify a customer cannot read another subject's cart/request/order detail.
- Checkout tests validate price/zone/point/availability and reserve eligible lots in a transaction. FEFO split allocation and duplicate payment capture idempotency are covered.
- Expiry worker releases held stock once; late payment is routed to review.

## Not verified / open risk

- No external PostgreSQL migration, rollback, privilege audit, `EXPLAIN`, lock-wait, pool saturation, or concurrent last-item race was run.
- No backup restore, recovery point, retention enforcement, or production data deletion drill was run.
- Staff authorization is enforced in API code using the configured database connection; the direct connection role and grants for a real deployment were not examined. Keep database credentials restricted and verify that role separation in staging.
- The schema has no complete ledger, payout/settlement model, rider assignment/handover records, deletion register, or retention cleanup worker.

**Status:** synthetic schema tests PASS; production PostgreSQL integrity and recovery INSUFFICIENT EVIDENCE.
