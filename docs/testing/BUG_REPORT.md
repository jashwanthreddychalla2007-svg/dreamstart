# Bug Report

## NB-SEC-001 — Seller-scoped list exposed whole mixed-order amount

- **Severity:** P2; **CVSS 3.1:** 4.3 (`AV:N/AC:L/PR:L/UI:N/S:C/C:L/I:N/A:N`).
- **Business impact:** A seller with valid AAL2 membership could see the parent total and currency for a mixed pantry/canteen order. This disclosed another seller's sales amount.
- **Component/files:** API staff order list, `apps/api/src/app.ts`; integration test `tests/integration/http.test.mjs`.
- **Environment:** Local synthetic in-memory PGlite; no hosted customer data.
- **Reproduction:** Create a paid order containing one line from each of two sellers in the same zone; authenticate as AAL2 staff for seller A only; request `GET /api/v1/staff/orders`; observe the parent `total` and `currency` in the list response.
- **Expected:** Seller-scoped users receive no parent-order financial total; zone-wide operations/admin users may receive the total.
- **Actual before fix:** Response exposed `total: 10000` (both synthetic line prices combined).
- **Root cause:** `staffOrders` selected `o.total,o.currency` for every authorized membership, even though `staffOrder` correctly suppresses those fields for seller-only staff.
- **Fix:** SQL now returns total/currency only when the order zone is in the caller's broad operations/admin scope; otherwise both are `NULL`.
- **Regression/retest:** Added assertions to the existing HTTP integration case. Reproduced failing before the fix; targeted test and complete suite pass after the fix.
- **Remaining risk:** Retest seller-property scoping against real PostgreSQL and every future staff list/export route. This audit did not assess deployed Render logs or other user roles.

## NB-P01 — Account deletion is intake-only

- **Severity:** P1 release blocker (privacy/product); CVSS not applicable because this is missing required functionality, not a demonstrated exploit.
- **Impact:** A customer can submit a deletion request, but the application has no execution path to revoke sessions, erase/anonymize eligible records, coordinate processors, or confirm completion. Play policy and launch privacy promises cannot be satisfied by request storage alone.
- **Files:** `apps/web/app/store.tsx`, `apps/api/src/app.ts`, `database/migrations/001_foundation.sql`, `003_commerce_lifecycle.sql`.
- **Actual:** Request row inserted and shown with status `received`; no deletion worker or identity-admin integration exists.
- **Fix:** Not implemented. Requires owner-approved retention/legal rules, verified identity deletion behavior, open-order/refund handling, processor contracts, and a backup erasure strategy. Do not delete customer/production data as a QA shortcut.
- **Retest:** Blocked pending approved deletion design and isolated synthetic accounts.
