# Authorization matrix

| Principal | Permitted data and operation | Required scope |
|---|---|---|
| Guest | Published catalogue and serviceability | Selected enabled zone |
| Customer | Own cart, preferences, requests and orders | Verified identity and subject policy |
| Canteen operator | Prep queue and ready signal | Active seller membership and order group |
| Canteen manager | Operator permissions plus menu and statements | Seller and zone |
| Rider | Assigned stops and one-time handover | Assignment, current shift and zone |
| Inventory | Batch receipts, holds, quarantine and picking | Stock location and zone |
| Operations | Consolidation, dispatch and exceptions | Zone |
| Support | Complaint transcript and bounded order view | Assigned case |
| Finance | Monetary snapshots, refunds and settlements | Financial scope, dual approval for adjustments |
| Campus manager | Serviceability, staffing and capacity | Campus |
| Security administrator | Access review and revocation | Audited administrative grant |
| Super administrator | Governed cross-campus configuration | MFA, independent approval for grants |

Customer tables enforce RLS after the server assumes the database customer role. API-only commerce commands must verify subject and zone explicitly. An authenticated token may identify staff, but a verified AAL2 claim and persisted membership are both required before staff data access. Policies above represent intended release roles. Unimplemented operations have no API grant. Local synthetic guest sessions use server-issued random cookies scoped to the loopback service.
