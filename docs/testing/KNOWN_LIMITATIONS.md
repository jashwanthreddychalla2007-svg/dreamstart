# Known Limitations

As of 11 December 2026. For implemented workflows and remaining work, see [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

- Render remains configured as a Free **preview** with synthetic test data. It is not a commercial production deployment; choose durable production plans, backups, a domain, monitoring, and recovery targets before launch. See [Render Free docs](https://render.com/docs/free).
- Supabase Auth, Razorpay, and Resend credentials were not supplied or tested against hosted accounts. Android password recovery and payment deep links still need a configured allowlist and device verification.
- Product image/document uploads are not implemented. `seller_documents` is metadata only; no object-storage bucket or evidence-review UI is configured.
- Notifications are stored in-app. Optional email supports order reservation and payment confirmation through a configured Resend sender; SMS and push are not connected.
- Settlements use a three-person approval/recording workflow but do not transfer funds. Bank payout, reconciliation against bank statements, and tax/accounting treatment need operator setup and review.
- Account export and identity deletion/anonymization paths are implemented and synthetically tested. Retention scheduling, external processor deletion, correction fulfillment, and deployed Supabase deletion drills remain open.
- No hosted PostgreSQL concurrency/RLS/restore test, Razorpay sandbox run, deployed HTTP smoke test, browser matrix, Android install/signing/Play review, accessibility review, performance/load test, or recovery drill was run.
- Dependency advisory status remains unknown because the earlier audit environment could not reach the package registry. No Gitleaks/Semgrep/ZAP scan ran. CSP remains unconfigured.
- No legal, tax, FSSAI, university, merchant, privacy, Play Console, or operational approvals are verified.
