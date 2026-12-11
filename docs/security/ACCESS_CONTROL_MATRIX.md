# Access Control Matrix

This matrix distinguishes implemented API checks from planned roles in `docs/security/permission-matrix.md`.

| Principal | Implemented/observed | Evidence and gap |
|---|---|---|
| Guest | Public enabled-zone catalogue; random server-issued guest cookie can own cart/preferences/requests/order subject | Guest cart flows synthetic-tested. Guest request abuse/rate profile and multi-device transfer not tested. |
| Customer | Own cart, favorites, preferences, requests, order list/detail through subject-scoped queries/RLS | Cross-subject tests pass in PGlite. Account deletion/export fulfillment is absent. |
| Partner | AAL2 plus seller membership; own seller groups and item lines | Detail is seller-filtered. Parent amount leakage in list fixed locally and regression-tested. Test every export/list route before pilot. |
| Operations/admin | AAL2 with zone-wide order scope; staff inventory/support and certain product controls | No UI/API to provision/revoke membership; elevated grant process is external and must be audited. |
| Finance | AAL2, zone-scoped refund/payment-review paths and distinct approver | Refund path exists; settlement ledger, payouts, finance close absent. |
| Support | AAL2, zone support queue, state/reply transition | Assignment semantics are partial; no attachment pipeline or case escalation. |
| Inventory | AAL2 and zone-scoped batches/stock changes | Synthetic CRUD paths exist; real database contention/receiving not tested. |
| Rider | Role value exists in schema | No rider assignment, assigned-stop, OTP/handover or earnings API was found. |
| Campus manager/super admin | Intended in documentation | No complete provisioning/configuration portal/API found. |

**Authorization boundary:** staff commands use the server database connection and application membership checks. Verify the deployed database role and permissions separately; customer RLS tests do not prove direct-database staff isolation.
