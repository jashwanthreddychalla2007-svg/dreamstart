# Security Remediation Report

## Completed locally

- `NB-SEC-001`: stopped seller-only staff order-list responses from disclosing mixed parent-order total/currency. Regression demonstrated the old value and passes after fix.
- `NB-SEC-002` (baseline headers): added `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, restrictive `Permissions-Policy`, `X-Permitted-Cross-Domain-Policies`, and production-only HSTS. Config-level regression and production build pass.

## Still open

- Implement a CSP policy with nonce/allowlist strategy verified against Next.js and Razorpay Checkout.
- Complete dependency advisory and secret-history scans in a network-enabled CI environment.
- Implement account deletion, session revocation, retention, and processor deletion after counsel/owner approval.
- Verify role grant/revoke, database privileges, PostgreSQL RLS/transaction behavior, and audit logs on isolated staging.
- Complete Android artifact signing/security review and real sandbox payment/recovery tests.

Changes are on the local audit branch only. No remote push or production deployment occurred.
