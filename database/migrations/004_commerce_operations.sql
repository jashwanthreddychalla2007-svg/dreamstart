ALTER TABLE nb.zones
  ADD COLUMN tax_bps integer NOT NULL DEFAULT 0 CHECK (tax_bps BETWEEN 0 AND 3000),
  ADD COLUMN tax_terms_ref text;

CREATE TABLE nb.commission_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id uuid NOT NULL REFERENCES nb.zones(id),
  commission_bps integer NOT NULL CHECK (commission_bps BETWEEN 0 AND 5000),
  effective_from timestamptz NOT NULL,
  terms_ref text NOT NULL,
  approved_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(zone_id,effective_from)
);
CREATE INDEX commission_terms_effective ON nb.commission_terms(zone_id,effective_from DESC);

ALTER TABLE nb.sellers
  ADD COLUMN verification_state text NOT NULL DEFAULT 'pending'
    CHECK (verification_state IN ('pending','approved','suspended','rejected')),
  ADD COLUMN approval_ref text,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE nb.variants
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE nb.points
  ADD COLUMN approval_ref text;

ALTER TABLE nb.orders DROP COLUMN total;
ALTER TABLE nb.orders
  ADD COLUMN discount_paise integer NOT NULL DEFAULT 0 CHECK (discount_paise>=0),
  ADD COLUMN tax_paise integer NOT NULL DEFAULT 0 CHECK (tax_paise>=0),
  ADD COLUMN coupon_code text,
  ADD COLUMN total integer GENERATED ALWAYS AS (subtotal-discount_paise+fee+tax_paise) STORED;

CREATE TABLE nb.coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code=upper(code) AND length(code) BETWEEN 3 AND 32),
  zone_id uuid NOT NULL REFERENCES nb.zones(id),
  discount_bps integer NOT NULL CHECK (discount_bps BETWEEN 1 AND 10000),
  max_discount_paise integer NOT NULL CHECK (max_discount_paise>0),
  min_subtotal_paise integer NOT NULL DEFAULT 0 CHECK (min_subtotal_paise>=0),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  max_redemptions integer CHECK (max_redemptions IS NULL OR max_redemptions>0),
  redemptions integer NOT NULL DEFAULT 0 CHECK (redemptions>=0),
  enabled boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at>starts_at),
  CHECK (max_redemptions IS NULL OR redemptions<=max_redemptions)
);
CREATE TABLE nb.coupon_redemptions (
  coupon_id uuid NOT NULL REFERENCES nb.coupons(id),
  order_id uuid NOT NULL UNIQUE REFERENCES nb.orders(id),
  subject uuid NOT NULL,
  amount_paise integer NOT NULL CHECK (amount_paise>0),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','used','released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(coupon_id,order_id)
);
CREATE UNIQUE INDEX coupon_one_active_per_subject ON nb.coupon_redemptions(coupon_id,subject)
  WHERE state IN ('reserved','used');

CREATE TABLE nb.deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES nb.orders(id),
  zone_id uuid NOT NULL REFERENCES nb.zones(id),
  point_id uuid NOT NULL,
  rider_subject uuid,
  state text NOT NULL DEFAULT 'awaiting_assignment'
    CHECK (state IN ('awaiting_assignment','assigned','picked_up','handover_review','delivered','cancelled')),
  handover_hash text NOT NULL,
  handover_ciphertext text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  assigned_by uuid,
  assigned_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(point_id,zone_id) REFERENCES nb.points(id,zone_id)
);
CREATE INDEX deliveries_rider_queue ON nb.deliveries(rider_subject,state,created_at DESC);
CREATE INDEX deliveries_zone_queue ON nb.deliveries(zone_id,state,created_at);
ALTER TABLE nb.deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY customer_order_delivery ON nb.deliveries FOR SELECT TO nightbite_customer
  USING (EXISTS(SELECT 1 FROM nb.orders o WHERE o.id=order_id AND o.subject=nb.subject()));
GRANT SELECT ON nb.deliveries TO nightbite_customer;

CREATE TABLE nb.ledger_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES nb.orders(id),
  seller_id uuid NOT NULL REFERENCES nb.sellers(id),
  kind text NOT NULL CHECK (kind IN ('sale','commission','refund','adjustment')),
  amount_paise integer NOT NULL CHECK (amount_paise<>0),
  reference text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_seller_time ON nb.ledger_entries(seller_id,created_at,id);

CREATE TABLE nb.settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id uuid NOT NULL REFERENCES nb.sellers(id),
  zone_id uuid NOT NULL REFERENCES nb.zones(id),
  period_start date NOT NULL,
  period_end date NOT NULL,
  gross_paise integer NOT NULL CHECK (gross_paise>=0),
  commission_paise integer NOT NULL CHECK (commission_paise>=0),
  net_paise integer NOT NULL CHECK (net_paise>=0),
  state text NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested','approved','paid','rejected','reconciliation')),
  requested_by uuid NOT NULL,
  approved_by uuid,
  paid_by uuid,
  payout_reference text,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(period_end>=period_start),
  CHECK(approved_by IS NULL OR approved_by<>requested_by),
  CHECK(paid_by IS NULL OR paid_by<>requested_by),
  UNIQUE(seller_id,period_start,period_end)
);
CREATE TABLE nb.settlement_entries (
  settlement_id uuid NOT NULL REFERENCES nb.settlements(id),
  ledger_entry_id bigint NOT NULL UNIQUE REFERENCES nb.ledger_entries(id),
  PRIMARY KEY(settlement_id,ledger_entry_id)
);
CREATE INDEX settlements_zone_state ON nb.settlements(zone_id,state,created_at DESC);

CREATE TABLE nb.revoked_subjects (
  subject uuid PRIMARY KEY,
  reason text NOT NULL,
  revoked_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nb.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject uuid NOT NULL,
  order_id uuid REFERENCES nb.orders(id),
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_subject_time ON nb.notifications(subject,created_at DESC);

CREATE TABLE nb.payment_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES nb.orders(id),
  subject uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_handoffs_expiry ON nb.payment_handoffs(expires_at);

CREATE TABLE nb.seller_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id uuid NOT NULL REFERENCES nb.sellers(id),
  kind text NOT NULL CHECK (kind IN ('fssai','tax','identity','bank','agreement','other')),
  storage_key text NOT NULL,
  review_state text NOT NULL DEFAULT 'pending' CHECK (review_state IN ('pending','approved','rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(seller_id,kind,storage_key)
);
