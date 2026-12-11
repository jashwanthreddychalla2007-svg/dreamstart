# Test Cases

Statuses refer to evidence collected on 11 December 2026. Automated case names map to `tests/integration`, `tests/unit`, and the Node test runner output. The full execution transcript is summarized in [TEST_EXECUTION_REPORT.md](TEST_EXECUTION_REPORT.md). Historical baseline findings are recorded in `INITIAL_PROJECT_AUDIT.md`; the current implementation state is in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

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
| NB-A14 | Coupon quote, checkout, replay, and expiry | Synthetic offer and basket | Server-calculated discount; duplicate checkout safe; expiry releases offer use | Pass | `commerce-lifecycle.test.mjs` |
| NB-A15 | Customer cancellation | Synthetic unpaid and paid orders | Unpaid stock hold released; eligible paid cancellation queues full refund review; ticket invalidated | Pass | `commerce-lifecycle.test.mjs` |
| NB-A16 | Transactional email outbox | Mock identity and Resend endpoints | One idempotent delivery; opted-out preference suppresses email | Pass | `commerce-lifecycle.test.mjs` |
| NB-A17 | Account deletion lifecycle | Mock Supabase identity service | Missing admin key leaves request retryable; configured deletion revokes subject and anonymizes retained records | Pass | `privacy-lifecycle.test.mjs` |
| NB-A18 | Rider delivery and seller settlement | Synthetic paid order and six staff identities | Operations dispatches; rider verifies customer code; ledger is created; request/approval/payout require distinct finance users; zone time settings validate | Pass | `operations-lifecycle.test.mjs` |

## Blocked / not-run release cases

| ID | Scenario | Status | Reason |
|---|---|---|---|
| NB-B01 | Supabase registration, recovery, email verification and staff AAL2 end-to-end | Blocked | No local provider URL/key or test identity was configured; recovery redirects need a deployed allowlist |
| NB-B02 | Razorpay sandbox pay, webhook ordering, refund and reconciliation | Blocked | No merchant sandbox credentials or configured webhook endpoint |
| NB-B03 | Android install, signed release build, 16 KB page-size run | Blocked | No generated native project, Android SDK/ADB, Gradle, EAS, or device |
| NB-B04 | PostgreSQL concurrency, migration against staging, backup restore | Blocked | No isolated staging database/backup target; hosted preview DB intentionally not touched |
| NB-N01 | Responsive viewport matrix and landscape layouts | Not run | Browser automation not installed; loopback HTTP smoke timed out |
| NB-N02 | Chrome/Edge/Firefox/Safari and mobile browser matrix | Not run | No cross-browser test runner available |
| NB-N03 | Core Web Vitals and staged load profiles | Not run | Lighthouse/k6 and safe staging target unavailable |
| NB-N04 | WCAG 2.2 AA, keyboard, TalkBack/VoiceOver, reduced motion | Not run | No browser/device assistive-tech run; contrast tests cover only selected tokens |
| NB-N05 | PWA install, update, offline and private-cache behavior | Not run | Service worker reviewed statically only |
| NB-N06 | Last-unit concurrent checkout race | Not run | Existing tests verify serial reservation paths, not multi-connection contention |
