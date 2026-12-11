# Data Safety Worksheet — Draft, Not for Submission

The rows below are source-derived candidates only. Confirm every answer against the final AAB, all SDKs, provider contracts, and production configuration before submitting Play Console declarations.

| Data category | Source evidence | Purpose / sharing | Status |
|---|---|---|---|
| Email and auth/session | Web registration/session proxy and Supabase Auth integration | Account access; provider receives auth credentials | Must confirm provider configuration, retention, verification, deletion |
| App activity / purchase history | Cart, order rows, order history endpoints | Checkout, fulfillment, support and finance | Present in schema; retention and disclosures unresolved |
| User-generated messages | Support/privacy request forms | Support and request processing | Stored in Postgres/staff queue; retention and access review pending |
| Financial transaction metadata | Provider payment/order/refund IDs and INR amounts | Payment verification/refund via Razorpay | No card number/CVV collection observed in app source; validate provider scope |
| Approximate service location | User-selected campus/hostel/approved handover point | Serviceability and delivery | Manual selection; no GPS permission found |
| Device identifiers/analytics/ads | None observed in inspected direct source dependencies | Transitive SDKs not fully audited | Unknown until final AAB and network capture review |

**Submission blockers:** no finalized privacy policy/verified operator contact, no deletion fulfillment, no SDK inventory, no processor data terms, no complete retention schedule, no final artifact. Do not copy this draft directly into Play Console.
