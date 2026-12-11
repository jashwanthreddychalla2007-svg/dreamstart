# Payment Test Report

## Implemented in source

Backend creates provider orders from server-calculated INR totals, verifies checkout HMAC and provider-captured status, validates raw-body webhook HMAC/event ID, deduplicates captures, checks amount/currency/order/stock hold, moves mismatches/late captures to review, and contains dual-person refund request/approval/reconciliation logic. Web UI includes a Razorpay Checkout script handoff. Android currently creates a test reservation and does not launch a payment handoff.

## Evidence

Synthetic tests cover checkout signature/webhook HMAC, duplicate captures, late/expired capture review, hold consumption, unmatched webhook handling, and refund authorization/idempotency behavior in the existing integration suite. No external provider call was made by this audit.

## Blockers

- No sandbox credentials, merchant account, webhook secret, or registered webhook endpoint were available locally or declared in `render.yaml`.
- No successful, failed, canceled, delayed, duplicate, out-of-order, network-interrupted, or refund transaction was observed at Razorpay.
- No settlement ledger, partner payout, gateway reconciliation report, finance close, or accounting sign-off exists.
- Card data scope/PCI assessment must be confirmed with the acquirer and qualified assessor; hosted checkout code alone is not proof of compliance.

**Decision:** payment integration is partial and sandbox readiness is blocked. Do not accept real payments.
