# Security Remediation Report

## Completed locally

- `NB-SEC-001`: stopped seller-only staff order-list responses from disclosing mixed parent-order total/currency. Regression demonstrated the old value and passes after fix.
- `NB-SEC-002` (baseline headers): added `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, restrictive `Permissions-Policy`, `X-Permitted-Cross-Domain-Policies`, and production-only HSTS. Config-level regression and production build pass.
- `NB-REL-001`: implemented verified account export and a deletion executor that checks open financial/delivery work, revokes access before provider deletion, removes personal app data, and anonymizes retained transaction/audit records. Mock-provider lifecycle test passes, including safe retry when the admin key is absent.
- Added a hashed, expiring payment-handoff ticket for Android hosted checkout. Automated coupon/cancellation/outbox and deletion tests pass against synthetic databases and mocked providers.
- Added correlation IDs to internal API error logs; responses continue to omit internal error details.

## Still open

- Implement a CSP policy with nonce/allowlist strategy verified against Next.js and Razorpay Checkout.
- Complete dependency advisory and secret-history scans in a network-enabled CI environment.
- Configure Supabase recovery redirects and complete provider deletion/export tests on isolated staging; set retention and processor-erasure policies with counsel/owner review.
- Verify role grant/revoke, database privileges, PostgreSQL RLS/transaction behavior, and audit logs on isolated staging.
- Complete Android artifact signing/security review and real sandbox payment/recovery tests; verify CSP, dependency advisories, and secret-history scanning.

Changes are on the local audit branch only. No remote push or production deployment occurred.
