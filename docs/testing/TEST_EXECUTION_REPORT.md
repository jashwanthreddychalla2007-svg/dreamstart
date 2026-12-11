# Test Execution Report

**Date:** 11 December 2026 · **Branch:** `codex/nightbite-qa-audit` · **Base:** `79319b4`.

## Dashboard

- Automated cases executed: **18** — **18 PASS**, 0 FAIL, 0 skipped. Pass rate among automated cases: **100%**.
- Static acceptance checks executed: **0**.
- Combined executed checks: **18** — **18 PASS**, 0 FAIL. Blocked/not-run cases are excluded from that rate and listed in `TEST_CASES.md`.
- Automated coverage percentage: **not measured**. No coverage instrument/report was available; no coverage claim is made.

## Commands and results

| Command | Exit | Result |
|---|---:|---|
| `pnpm --filter @nightbite/api build` | 0 | API TypeScript build passed |
| `pnpm --filter @nightbite/web build` | 0 | Optimized Next.js production build passed |
| `pnpm --filter @nightbite/mobile typecheck` | 0 | Expo source typecheck passed |
| `pnpm test` | 0 | 18 tests passed, 0 failed, including coupons, cancellation, email outbox, account deletion, rider delivery, settlements, and time validation |
| `git diff --check` | 0 | Passed; Git warned about LF-to-CRLF conversion |
| `pnpm audit --audit-level=low` | blocked | Registry advisory endpoint returned DNS `ENOTFOUND`; no vulnerability result obtained |
| `pnpm --filter @nightbite/mobile exec expo config --type public` | 1 | Printed config (SDK 58, package `com.nightbite.app`, INTERNET permission) then failed writing telemetry state to protected `C:\Users\lenovo\.expo` |
| `Invoke-WebRequest http://127.0.0.1:4310/` against local Next server | blocked | Client timed out after 15s despite Next reporting ready; server was stopped. No live response-header claim. |

## Isolation and safety

Automated integration tests create local PGlite memory databases, synthetic UUIDs, a temporary local JWKS/identity HTTP server, and mocked payment/email fetches. They did not send real mail/notifications, contact a real payment provider, mutate Render, or use customer records. Account deletion's identity-provider success and missing-credential paths were exercised against a local mock. No hosted provider or production account was used. Android tooling, Play Console, scanners, browser automation, and a durable staging database were unavailable.

The baseline suite and seller-total regression history are in the initial audit report. The current suite passed after adding coupon pricing/replay, customer cancellation, transactional email outbox, account-deletion, rider delivery, and settlement lifecycle coverage. It remains synthetic evidence only.
