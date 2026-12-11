# Threat model and verification plan

| Boundary or asset | Failure mode | Control and evidence required |
|---|---|---|
| Customer → API | Guessed order IDs or client prices | Verify issuer/audience/expiry, scope queries by subject and reprice from catalogue. Test with two customer accounts. |
| Staff → campus data | One partner reads another partner’s orders | Scoped membership and assignment predicates on every operation, MFA for staff, immutable audit evidence. |
| Inventory → checkout | Two carts buy the final unit | Lock eligible batches in deterministic order, check expiry and capacity, commit all lines together. Run a two-connection race. |
| PSP → API | Duplicate or mismatched capture | Authenticate raw request, reconcile amount, currency and provider order, unique payment/event keys. |
| Refund → ledger | Operator approves their own reimbursement | Separate initiator and approver, limit remaining refundable paise, reconcile to provider. |
| Delivery → handover | OTP guessed or reused | Short expiry, per-delivery attempt budget, assignment check and single atomic consumption. |
| Worker → external provider | Retry repeats external effect | Durable outbox, bounded retry, idempotency and monitored dead-letter recovery. |
| Device → identity | Leaked token in logs, deep link or backup | Native secure storage, scoped redirect allowlist, web HttpOnly sessions, structured redacted logs. |
| Upload → storage | Private documents exposed | Private buckets, size and content inspection, short-lived signed grants. |
| Release → users | Unreviewed dependencies or signing key exposure | Lockfile, audited build scripts, SBOM, protected signing identity, artifact hash and release review. |

Evidence must distinguish design, implemented controls, passing tests and deployment checks. Escalate paid-order mismatches to finance and operations. Suspend affected service zones during a recall or unauthorized inventory change. Preserve timestamps, correlation IDs and redacted evidence. The incident lead checks CERT-In reportability immediately.
