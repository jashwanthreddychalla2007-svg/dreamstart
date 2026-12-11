ALTER TABLE nb.orders
  ADD COLUMN provider_receipt text UNIQUE,
  ADD COLUMN provider_state text NOT NULL DEFAULT 'none'
    CHECK (provider_state IN ('none','creating','ready','review'));

ALTER TABLE nb.holds
  ADD COLUMN released_at timestamptz,
  ADD COLUMN consumed_at timestamptz,
  ADD CONSTRAINT holds_single_terminal_state CHECK (released_at IS NULL OR consumed_at IS NULL);

ALTER TABLE nb.payment_events
  ALTER COLUMN order_id DROP NOT NULL,
  ADD COLUMN provider_event_id text UNIQUE;

CREATE INDEX orders_expiring_holds ON nb.orders(expires_at,id)
  WHERE state='awaiting_payment';
CREATE INDEX payment_events_order ON nb.payment_events(order_id,created_at DESC);

CREATE TABLE nb.favorites (
  subject uuid NOT NULL,
  variant_id uuid NOT NULL REFERENCES nb.variants(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(subject,variant_id)
);
ALTER TABLE nb.favorites ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_favorites ON nb.favorites TO nightbite_customer
  USING(subject=nb.subject()) WITH CHECK(subject=nb.subject());
GRANT SELECT,INSERT,DELETE ON nb.favorites TO nightbite_customer;

ALTER TABLE nb.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE nb.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE nb.events ENABLE ROW LEVEL SECURITY;
CREATE POLICY customer_order_items ON nb.items FOR SELECT TO nightbite_customer
  USING (EXISTS(SELECT 1 FROM nb.orders o WHERE o.id=order_id AND o.subject=nb.subject()));
CREATE POLICY customer_order_groups ON nb.groups FOR SELECT TO nightbite_customer
  USING (EXISTS(SELECT 1 FROM nb.orders o WHERE o.id=order_id AND o.subject=nb.subject()));
CREATE POLICY customer_order_events ON nb.events FOR SELECT TO nightbite_customer
  USING (EXISTS(SELECT 1 FROM nb.orders o WHERE o.id=order_id AND o.subject=nb.subject()));
GRANT SELECT ON nb.items,nb.groups,nb.events TO nightbite_customer;

CREATE TABLE nb.refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES nb.orders(id),
  provider_payment text NOT NULL,
  amount integer NOT NULL CHECK(amount>0),
  reason text NOT NULL,
  state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','submitting','reconciliation','pending','processed','failed','rejected')),
  idempotency_key text NOT NULL UNIQUE DEFAULT gen_random_uuid()::text,
  provider_refund text UNIQUE,
  requested_by uuid NOT NULL,
  approved_by uuid,
  rejected_by uuid,
  provider_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(approved_by IS NULL OR approved_by<>requested_by),
  CHECK(rejected_by IS NULL OR rejected_by<>requested_by)
);
CREATE INDEX refunds_order_state ON nb.refunds(order_id,state,created_at);
ALTER TABLE nb.refunds ENABLE ROW LEVEL SECURITY;
CREATE POLICY customer_order_refunds ON nb.refunds FOR SELECT TO nightbite_customer
  USING (EXISTS(SELECT 1 FROM nb.orders o WHERE o.id=order_id AND o.subject=nb.subject()));
GRANT SELECT ON nb.refunds TO nightbite_customer;

CREATE TABLE nb.refund_webhook_events (
  provider_event_id text PRIMARY KEY,
  refund_id uuid REFERENCES nb.refunds(id),
  provider_refund text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE nb.requests
  ADD COLUMN zone_id uuid REFERENCES nb.zones(id),
  ADD COLUMN order_id uuid REFERENCES nb.orders(id),
  ADD COLUMN assigned_to uuid,
  ADD COLUMN reply text,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN due_at timestamptz NOT NULL DEFAULT (now()+interval '48 hours');
CREATE INDEX requests_support_queue ON nb.requests(zone_id,state,due_at,created_at);

CREATE TABLE nb.stock_movements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES nb.batches(id),
  actor uuid NOT NULL,
  action text NOT NULL CHECK(action IN ('received','reconciled','quarantined','released')),
  on_hand_before integer NOT NULL CHECK(on_hand_before>=0),
  on_hand_after integer NOT NULL CHECK(on_hand_after>=0),
  quarantined_before boolean NOT NULL,
  quarantined_after boolean NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_batch_time ON nb.stock_movements(batch_id,created_at DESC);
ALTER TABLE nb.audit ADD COLUMN details text;
