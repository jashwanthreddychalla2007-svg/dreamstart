# Data Retention Verification

**Result:** no production retention periods or automated deletion jobs verified.

- `requests`, orders, payment/refund events, stock movements, audit entries, and support replies are persisted. No general retention/erasure worker was found; the worker only releases expired order holds.
- The privacy inventory explicitly defers retention to owner/accountant/legal review. The UI describes deletion as a request, not immediate fulfillment.
- Render Blueprint uses Singapore services and a Free Postgres database. Render documents that Free Postgres expires 30 days after creation, is limited to 1 GB, and has no backups; it is not a retention or recovery plan. Confirm exact production data/log location and vendor retention with Render.
- CERT-In's official 2022 directions specify secure rolling 180-day ICT log retention within Indian jurisdiction for covered entities. The project region is Singapore; applicability, log location, and a compliant architecture must be reviewed with Indian counsel and the provider. No compliance conclusion is made.
- MeitY published the DPDP Act commencement notification and DPDP Rules 2025 with phased commencement. Review the official [Rules page](https://www.meity.gov.in/documents/act-and-policies/digital-personal-data-protection-rules-2025-gDOxUjMtQWa) and [Act commencement Gazette](https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf) against the actual launch date and processing role.

No data-retention/deletion test passed because the retention schedule and isolated production-like database were unavailable.
