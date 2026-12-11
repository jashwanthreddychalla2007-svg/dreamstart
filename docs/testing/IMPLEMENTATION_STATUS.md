# NIGHTBITE implementation status

**Updated:** 11 December 2026 · **Scope:** local code changes and synthetic verification on `codex/nightbite-qa-audit`.

This report separates implemented application flows from external setup and evidence that still require an operator. A passing local suite does not establish readiness for real customers or live payments.

## Implemented in this branch

### Customers

- Web and Android source include email/password sign-in, registration, recovery, account preferences, saved items, service-area selection, catalogue browsing, cart, checkout, order history, support, and privacy request forms.
- Server recalculates coupons, tax, delivery charges, stock, and totals; checkout is idempotent and has a ten-minute inventory hold.
- Web and mobile support coupon quotes, secure Razorpay handoff, payment status verification, and retrying payment from an order. Android returns through the `nightbite://` scheme.
- Customers can cancel unpaid reservations and release inventory; eligible paid orders can be cancelled before sellers accept, with a full refund sent for independent finance review.
- Order and delivery updates appear in the app. Customer handover codes are protected and only shown after rider assignment.
- Account export retrieves verified identity details and application order, cart, preference, support, and notification data. Deletion blocks active financial or delivery work, deletes the identity account, revokes old sessions, removes profile data, and anonymizes retained transaction records.

### Sellers, riders, support, operations, finance, and administrators

- Staff access requires a verified AAL2 session; web and Android provide TOTP enrollment and challenge flows.
- Seller workspaces create and edit unpublished catalogue items with required product disclosures; an approved reviewer controls publication.
- Operations can dispatch ready paid orders and assign a zone-authorized rider. Riders confirm pickup and complete handover with a protected six-digit code; failed attempts lock for review.
- Inventory receiving, quarantine, adjustments, FEFO allocation, audit history, support queues, customer responses, payment reviews, and refund requests/approvals are available through scoped API workflows.
- Administrators can onboard and approve sellers, manage campuses/areas/points, configure tax/commission/coupons, and grant or revoke scoped staff access.
- Delivery creates seller sale/commission ledger entries. Settlements require separate request, approval, and payout recording with an external reference.
- In-app notifications cover commerce and delivery changes. A retryable, idempotent Resend outbox handles order-created and payment-confirmed email when credentials are configured.

### Release and security changes

- Render Blueprint includes the preview API, web, and database configuration; secrets remain environment variables. The preview guard and synthetic campus remain enabled.
- Migrations add commerce operations and retryable transactional email claims. APIs include payment handoffs, privacy export/deletion, and seller-scoped summaries.
- Web builds with baseline response security headers. Internal server errors are logged with correlation IDs.

## Still open before real commercial operation

### External accounts and operator decisions

- Configure Supabase Auth, password recovery redirect allowlists, server-only admin key, and verify production user flows.
- Configure Razorpay sandbox, verify payment/refund/webhook flows on isolated staging, then obtain merchant approval and production credentials before accepting live payments.
- Configure a verified Resend sender and test delivery, bounce, retry, and suppression behavior. Push/SMS channels are not integrated.
- Configure a durable, restricted object store and product-image/document upload and review workflow. The `seller_documents` table currently stores metadata only.
- Connect settlements to an approved bank/payout process; the app records external payout references and does not move bank funds.
- Obtain campus, seller, food-safety, tax, privacy, consumer-support, and business approvals; configure operating hours, service points, prices, and real seller disclosures.

### Technical release evidence and remaining features

- Render is a **Free preview**, not a commercial production deployment. Choose durable paid services, backups, alerting, domain, TLS, and recovery targets before launch; keep the production acceptance guard in place until reviewed.
- No hosted PostgreSQL migration/concurrency, backup restore, provider sandbox, deployed HTTP, browser/device, accessibility, performance/load, or Google Play signing/review run was performed.
- Product image upload, seller-document evidence review, email marketing, native push/SMS, self-service contact-detail correction, and retention scheduling are not present.
- Password-reset redirects and Razorpay callbacks need end-to-end verification against the actual Supabase project and Android build. OAuth/Google and phone verification are not implemented.
- CSP, dependency/secret scanning, database privilege/RLS verification on staging, operator runbooks, monitoring/alerting, and incident recovery drills remain open.

## Verification evidence

- `pnpm --filter @nightbite/api build` — passed.
- `pnpm --filter @nightbite/web build` — passed.
- `pnpm --filter @nightbite/mobile typecheck` — passed.
- `pnpm test` — 18 passed, 0 failed. Integration tests use in-memory PGlite, synthetic subjects, a local mock identity server, and mocked email/payment services; no production resources or real recipients were used.
