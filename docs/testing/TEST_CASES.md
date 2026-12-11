# Test Cases

Statuses refer to evidence collected on 11 December 2026. Automated case names map to `tests/integration`, `tests/unit`, and the Node test runner output. The full execution transcript is summarized in [TEST_EXECUTION_REPORT.md](TEST_EXECUTION_REPORT.md).

## Executed automated cases

| ID | Module / objective | Preconditions and data | Expected result | Actual / status | Evidence |
|---|---|---|---|---|---|
| NB-A01 | Service hours including overnight windows | Synthetic timezone and clock values | Open/closed result follows configured local time | Pass | `pnpm test`, named test |
| NB-A02 | Checkout minimum and one-canteen limit | Synthetic basket and zone | Invalid basket rejected | Pass | `commerce-lifecycle.test.mjs` |
| NB-A03 | FEFO reservation split across lots | Synthetic expiring batches | Stock allocated across eligible lots in expiry order | Pass | `commerce-lifecycle.test.mjs` |
| NB-A04 | Captured payment consumes reservation once | Synthetic capture delivered twice | One consumption; duplicate is idempotent | Pass | `commerce-lifecycle.test.mjs` |
| NB-A05 | Expiry and late capture | Expiring synthetic order | Holds release once; late capture enters review | Pass | `commerce-lifecycle.test.mjs` |
| NB-A06 | Webhook signature and duplicate event | Generated HMAC and synthetic provider event | Bad signature rejected; repeat/unmatched event handled safely | Pass | `commerce-lifecycle.test.mjs` |
| NB-A07 | Repeatable migrations and fixture safety | In-memory PGlite | Migrations/seed repeat; proposed location stays closed | Pass | `foundation.test.mjs` |
| NB-A08 | Customer role owns cart rows | Two synthetic UUID subjects | One subject cannot read/write the other's cart | Pass | `foundation.test.mjs` |
| NB-A09 | JWT, audience, staff MFA, request ownership and seller scope | Local JWKS server and synthetic memberships/orders | Invalid claims rejected; staff needs AAL2; seller view is scoped | Pass after NB-SEC-001 fix | `http.test.mjs`; test was reproduced failing before fix |
| NB-A10 | Local checkout reservation/idempotency | In-memory database and synthetic inventory | Repeated key does not duplicate an order or hold | Pass | `http.test.mjs` |
| NB-A11 | Web security-header configuration | Production/development config states | Baseline headers included; HSTS production only | Pass | `security-headers.test.mjs` |
| NB-A12 | Midnight theme contrast sample | Design token CSS | Tested foreground/background pairs meet 4.5:1 | Pass | `theme.test.mjs` |
| NB-A13 | Modern theme contrast sample | Design token CSS | Tested foreground/background pairs meet 4.5:1 | Pass | `theme.test.mjs` |

## Executed static acceptance check

| ID | Objective | Expected | Actual / status | Evidence |
|---|---|---|---|---|
| NB-P01 | Account deletion request completes or anonymizes eligible account data | Verified request triggers completion, session revocation, and retained-record handling | **Fail** — endpoint only records a `deletion` request; no fulfillment worker or deletion API exists | `apps/api/src/app.ts` request route and `apps/web/app/store.tsx` deletion page |

## Blocked / not-run release cases

| ID | Scenario | Status | Reason |
|---|---|---|---|
| NB-B01 | Supabase registration, recovery, email verification and staff AAL2 end-to-end | Blocked | No local provider URL/key or test identity was configured |
| NB-B02 | Razorpay sandbox pay, webhook ordering, refund and reconciliation | Blocked | No merchant sandbox credentials or configured webhook endpoint |
| NB-B03 | Android install, signed release build, 16 KB page-size run | Blocked | No generated native project, Android SDK/ADB, Gradle, EAS, or device |
| NB-B04 | PostgreSQL concurrency, migration against staging, backup restore | Blocked | No isolated staging database/backup target; hosted preview DB intentionally not touched |
| NB-N01 | Responsive viewport matrix and landscape layouts | Not run | Browser automation not installed; loopback HTTP smoke timed out |
| NB-N02 | Chrome/Edge/Firefox/Safari and mobile browser matrix | Not run | No cross-browser test runner available |
| NB-N03 | Core Web Vitals and staged load profiles | Not run | Lighthouse/k6 and safe staging target unavailable |
| NB-N04 | WCAG 2.2 AA, keyboard, TalkBack/VoiceOver, reduced motion | Not run | No browser/device assistive-tech run; contrast tests cover only selected tokens |
| NB-N05 | PWA install, update, offline and private-cache behavior | Not run | Service worker reviewed statically only |
| NB-N06 | Last-unit concurrent checkout race | Not run | Existing tests verify serial reservation paths, not multi-connection contention |
