# Initial Project Audit

**Audit date:** 11 December 2026
**Repository:** `outputs/dreamstart`
**Baseline:** clean `main` at `79319b4`; local rollback branch `codex/nightbite-qa-audit` created before audit edits.
**Environment:** Node 24.24.0, pnpm 11.25.0. Synthetic local tests use PGlite in memory. No `.env`, `DATABASE_URL`, Supabase URL, or Razorpay credentials were present in the local environment. No production database was touched.

## Architecture found

- pnpm/Turborepo monorepo. Next.js 16.5.1 storefront/PWA (`apps/web`), TypeScript/Nest-compatible Express API (`apps/api`), Expo SDK 58 / React Native source (`apps/mobile`), typed API client, design tokens, and three SQL migrations.
- PostgreSQL is the hosted database target. Local API mode uses an embedded PGlite database; automated integration tests use isolated in-memory PGlite instances and synthetic fixtures.
- Render Blueprint defines a **preview**, not a commercial production environment: two Free web services and a Free PostgreSQL database in Singapore. The API is explicitly guarded as `NIGHTBITE_DEPLOYMENT=preview`; the production-acceptance guard remains in place.
- Web login depends on Supabase Auth; payment endpoints depend on Razorpay. Neither integration was configured locally. The browser checkout code exists, but payment success was not exercised against a provider.

## Feature classification

| Area | Audit classification |
|---|---|
| Catalogue, manual service-area selection, text search, category filter, cart, favorites, theme preference | Implemented at preview scope; synthetic data and selected flows covered by tests |
| Customer authentication | Partial; web session proxy exists, provider configuration and full MFA/recovery journey not verified |
| Checkout and inventory reservations | API implementation exists; minimum basket, seller constraints, FEFO split lots, idempotent reserve, and payment event paths have synthetic tests |
| Payment | Partial; server order/verification/webhook/refund code and web Razorpay handoff exist; no sandbox credentials or observed provider transaction |
| Staff operations | Partial; AAL2 and membership-scoped preparation, support, stock, and refund actions exist; no user/role provisioning workflow |
| Android | Expo source for browse, cart/reservation, orders, support, and preferences; no generated native project, APK/AAB, emulator, or device evidence |
| PWA | Manifest, icons, service worker, offline document; installation/cache-update behavior not exercised |
| Privacy | Request intake exists; export/correction/deletion fulfillment, retention enforcement, and processor deletion are not implemented/verified |
| Rider dispatch, handover OTP, notification delivery, ledger, partner settlements/payouts, finance close, admin/campus configuration, attachments | Not present as complete operational workflows |

## Baseline and work performed

- Fresh production build: `pnpm exec turbo run build --force` — passed for API and web, with cache bypassed.
- Full automated suite: `pnpm test` — 13 tests passed after the remediation below.
- Mobile source: `pnpm --filter @nightbite/mobile typecheck` — passed.
- Added baseline web security headers and a regression test. Fixed a seller-scoped order-list disclosure of the whole mixed-order total; its regression was first reproduced, then passed after the fix.
- `git diff --check` passed. Only line-ending conversion warnings were reported.

## Verification limits

`pnpm audit` could not reach `registry.npmjs.org` (DNS `ENOTFOUND`). Expo config printed its resolved settings but exited when the CLI tried writing under protected `C:\Users\lenovo\.expo`. Android SDK/build tools, ADB, EAS, Gitleaks, Semgrep, Playwright, and Lighthouse were unavailable. A local Next server started, but the managed environment's HTTP client timed out connecting to loopback; the server was stopped. Therefore no browser/device visual, live HTTP-header, hosted-database, payment-provider, or Play Console claim is made.

## Release impact

The repository is a useful synthetic preview foundation, not a verified commercial store. See [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) and [FINAL_RELEASE_READINESS.md](FINAL_RELEASE_READINESS.md) for gates and decisions.
