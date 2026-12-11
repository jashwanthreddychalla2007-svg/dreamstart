# Test Execution Report

**Date:** 11 December 2026 · **Branch:** `codex/nightbite-qa-audit` · **Base:** `79319b4`.

## Dashboard

- Automated cases executed: **13** — **13 PASS**, 0 FAIL, 0 skipped. Pass rate among automated cases: **100%**.
- Static acceptance checks executed: **1** — **0 PASS**, **1 FAIL** (account deletion fulfillment missing).
- Combined executed checks: **14** — **13 PASS**, **1 FAIL**; pass rate **92.9%**. Blocked/not-run cases are excluded from that rate and listed in `TEST_CASES.md`.
- Automated coverage percentage: **not measured**. No coverage instrument/report was available; no coverage claim is made.

## Commands and results

| Command | Exit | Result |
|---|---:|---|
| `pnpm exec turbo run build --force` | 0 | API TypeScript build and optimized Next.js production build passed; cache bypassed, 2 tasks successful |
| `pnpm test` | 0 | 13 tests passed, 0 failed |
| `node --test tests/integration/http.test.mjs` | 0 after fix | 2 tests passed, including seller scoped totals |
| `pnpm --filter @nightbite/mobile typecheck` | 0 | Expo source typecheck passed |
| `git diff --check` | 0 | Passed; Git warned about LF-to-CRLF conversion |
| `pnpm audit --audit-level=low` | blocked | Registry advisory endpoint returned DNS `ENOTFOUND`; no vulnerability result obtained |
| `pnpm --filter @nightbite/mobile exec expo config --type public` | 1 | Printed config (SDK 58, package `com.nightbite.app`, INTERNET permission) then failed writing telemetry state to protected `C:\Users\lenovo\.expo` |
| `Invoke-WebRequest http://127.0.0.1:4310/` against local Next server | blocked | Client timed out after 15s despite Next reporting ready; server was stopped. No live response-header claim. |

## Isolation and safety

Automated integration tests create local PGlite memory databases, synthetic UUIDs, a temporary local JWKS HTTP server, and mocked payment fetches. They did not send mail/notifications, contact a real payment provider, mutate Render, or use customer records. Local `.env` and payment/auth credentials were absent. Android tooling, Play Console, scanners, browser automation, and a durable staging database were unavailable.

The 12-case baseline suite passed before the new checks. The mixed-order seller-total regression initially failed with the API returning `10000` instead of `null`; after the API fix, the targeted integration test and the 13-case full suite passed.
