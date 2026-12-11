# NIGHTBITE API contract

Base path: `/api/v1`. Responses are JSON, private responses use `Cache-Control: no-store`, and errors contain `{ status, message, requestId }`.

## Customer and public routes

| Method and path | Purpose | Access |
|---|---|---|
| `GET /health` | Process and database check; always reports `commercial: false` | Public |
| `GET /locations` | Enabled locations, approved handover points and price thresholds | Public |
| `GET /products?zone=<uuid>&q=<text>` | Published catalogue and available stock | Public |
| `GET, PUT /cart` | Read or replace the caller's cart | Guest cookie or customer JWT |
| `POST /cart/merge` | Merge the signed-in customer's server cart and saved products with the presented guest session | Customer JWT plus guest cookie |
| `GET, PUT /favorites` | Read or replace saved product IDs | Guest cookie or customer JWT |
| `GET, PUT /preferences` | Read or save theme and notification preferences | Guest cookie or customer JWT |
| `POST, GET /requests` | Create or list the caller's support, export, correction or deletion request | Guest cookie or customer JWT |
| `POST /checkout` | Validate serviceability, prices, thresholds and limits; reserve stock and create one parent order | Guest cookie or customer JWT |
| `GET /orders` | List the caller's orders | Guest cookie or customer JWT |
| `GET /orders/:id` | Read the caller's order, lines, seller progress, refund states and event history | Guest cookie or customer JWT |
| `POST /orders/:id/payment` | Create or return the server-owned provider order | Guest cookie or customer JWT |
| `POST /orders/:id/verify-payment` | Verify checkout signature, then confirm captured payment with the provider | Guest cookie or customer JWT |

The customer must send a UUID idempotency key, zone, approved point, product lines and displayed expected total to checkout. The API independently loads current prices and stock; a stale total or unavailable item returns `409`. The basket minimum excludes the delivery fee. One order accepts at most one canteen and at most two seller pickup sources.

## Provider callbacks

| Method and path | Purpose | Access |
|---|---|---|
| `POST /payments/webhook` | Verify the exact raw-body HMAC, deduplicate the provider event, apply captured payments and update refund state | Razorpay signature and event ID headers |

Register `payment.captured`, `refund.created`, `refund.processed` and `refund.failed`. Unknown events are acknowledged after signature verification. Mismatched or late captures are recorded for review and do not consume released stock.

## Staff routes

All staff routes require a verified AAL2 token and an active `nb.memberships` row.

| Method and path | Scope |
|---|---|
| `GET /staff/scopes` | The caller's memberships |
| `GET /staff/orders?state=<state>` | Partner's own seller groups or operations/admin orders in their zone |
| `GET /staff/orders/:id` | The same scope; partner projections contain only their own product lines |
| `PUT /staff/orders/:id/group` | Advance or reject an eligible seller group within the caller's scope |
| `GET /staff/payment-reviews` | Finance/admin zone |
| `GET /staff/refunds` | Finance/admin zone |
| `POST /staff/orders/:id/refunds` | Record a partial or full refund request, capped against remaining captured value |
| `POST /staff/refunds/:id/approve` | A different finance identity approves and submits; the same approver retries uncertain submissions with the same provider idempotency key |
| `POST /staff/refunds/:id/reject` | A different finance identity rejects an unapproved request |
| `GET /staff/requests` | Support, operations or admin in the request's service area |
| `POST /staff/requests/:id/respond` | Assign, acknowledge, progress or resolve a request within scope |
| `GET /staff/inventory` | Inventory/operations/admin lot view within their zone |
| `GET /staff/inventory/variants` | Product IDs eligible for receiving within scope |
| `POST /staff/inventory/batches` | Receive a unique, non-expired lot with a reason |
| `PUT /staff/inventory/batches/:id` | Reconcile on-hand count or quarantine/release a lot; cannot undercut active holds |
| `GET /staff/inventory/batches/:id/movements` | Read the scoped audit trail for a lot |
| `PUT /staff/inventory/variants/:id/published` | Operations/admin publish or immediately block a product |

## State transitions

```text
Order: awaiting_payment -> paid -> seller groups progress
                     \-> expired -> payment_review (if a late capture arrives)
Payment setup: none -> creating -> ready
                            \-> review (ambiguous provider response; finance reconciliation)
Reservation: active -> consumed (verified capture) | released (expiry)
Seller group: waiting -> queued -> preparing -> ready
                       \-> rejected
Refund: requested -> submitting -> pending -> processed | failed
                        \-> reconciliation (retry only with the same approved request)
                        \-> rejected (independent finance review)
Support: received -> acknowledged -> in_progress -> resolved
Inventory: received -> available -> reconciled | quarantined -> released
```

Order delivery, rider assignment, dispatch, automated cancellation, support data export/deletion completion and partner settlements are not implemented by this contract yet.
