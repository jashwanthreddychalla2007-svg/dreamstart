# Foundation schema

```mermaid
erDiagram
  CAMPUSES ||--o{ ZONES : contains
  ZONES ||--o{ POINTS : authorizes
  ZONES ||--o{ SELLERS : serves
  SELLERS ||--o{ VARIANTS : offers
  VARIANTS ||--o{ BATCHES : supplies
  POINTS ||--o{ ORDERS : receives
  ORDERS ||--|{ ITEMS : snapshots
  ORDERS ||--|{ GROUPS : coordinates
  ORDERS ||--o{ HOLDS : reserves
  BATCHES ||--o{ HOLDS : allocates
  ORDERS ||--o{ PAYMENT_EVENTS : reconciles
  ORDERS ||--o{ REFUNDS : tracks
  ORDERS ||--o{ EVENTS : records
  ORDERS ||--o{ OUTBOX : enqueues
  ORDERS ||--o{ REQUESTS : supports
  ZONES ||--o{ REQUESTS : routes
  VARIANTS ||--o{ FAVORITES : saves
  BATCHES ||--o{ STOCK_MOVEMENTS : audits
  SELLERS ||--o{ MEMBERSHIPS : scopes
```

The isolated nb schema keeps internal relations out of the default public API schema. Migration 003 adds one-use hold terminal states, provider-order creation state, payment and refund webhook deduplication, partial/full refund ledger rows, saved products, assigned support requests with a 48-hour acknowledgement target, stock movement audits, and customer row policies for order items, seller groups, events and refunds. Customer-visible order details are read only through the parent order's subject policy. Payment provider writes and staff commands use the API service connection and explicit membership checks.

The API's local server runs the expiry loop itself. A separately deployed worker is optional for PostgreSQL and must use a database connection already migrated by the deployment pipeline. Production credentials still require reviewed least-privilege role separation, a restore drill and multi-connection concurrency verification.
