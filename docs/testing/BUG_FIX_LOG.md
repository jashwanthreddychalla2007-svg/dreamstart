# Bug Fix Log

| ID | Change | Evidence | Retest | State |
|---|---|---|---|---|
| NB-SEC-001 | Scoped staff order list now withholds parent total/currency outside operations/admin zone scope | Before fix, integration assertion received `10000`; SQL now gates both fields by broad zone scope | `node --test tests/integration/http.test.mjs`; `pnpm test` | Fixed locally on `codex/nightbite-qa-audit`; not pushed |
| NB-SEC-002 | Added web response hardening headers: nosniff, frame denial, strict-origin referrer policy, restrictive permissions, and production HSTS | `apps/web/next.config.mjs` | `tests/unit/security-headers.test.mjs`; production build | Fixed locally; live HTTP response could not be reached from this environment |

No database migration or production configuration change was made. CSP remains a separate follow-up because the app loads Next scripts and Razorpay Checkout and requires a compatible allowlist/nonce test.
