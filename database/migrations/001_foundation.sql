CREATE SCHEMA nb;
REVOKE ALL ON SCHEMA nb FROM PUBLIC;
CREATE ROLE nightbite_customer NOLOGIN;
GRANT USAGE ON SCHEMA nb TO nightbite_customer;

CREATE TABLE nb.campuses (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, country text NOT NULL,
 state text NOT NULL, city text, university text NOT NULL, synthetic boolean NOT NULL DEFAULT false
);
CREATE TABLE nb.zones (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campus_id uuid NOT NULL REFERENCES nb.campuses,
 hostel text NOT NULL, enabled boolean NOT NULL DEFAULT false, approval_ref text,
 opens time NOT NULL, closes time NOT NULL, tz text NOT NULL DEFAULT 'Asia/Kolkata',
 delivery_paise integer NOT NULL CHECK (delivery_paise >= 0), min_paise integer NOT NULL DEFAULT 0 CHECK (min_paise>=0),
 CHECK (NOT enabled OR nullif(trim(approval_ref),'') IS NOT NULL)
);
CREATE TABLE nb.points (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), zone_id uuid NOT NULL REFERENCES nb.zones,
 name text NOT NULL, approved boolean NOT NULL DEFAULT false, UNIQUE (id,zone_id)
);
CREATE TABLE nb.sellers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), zone_id uuid NOT NULL REFERENCES nb.zones,
 name text NOT NULL, source text NOT NULL CHECK(source IN ('pantry','canteen')), enabled boolean NOT NULL DEFAULT false,
 UNIQUE(id,zone_id)
);
CREATE TABLE nb.variants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seller_id uuid NOT NULL REFERENCES nb.sellers,
 sku text UNIQUE NOT NULL, name text NOT NULL, category text NOT NULL, unit text NOT NULL,
 description text NOT NULL, disclosures jsonb NOT NULL DEFAULT '{}', published boolean NOT NULL DEFAULT false,
 price_paise integer NOT NULL CHECK (price_paise BETWEEN 1 AND 1000000),
 CHECK (NOT published OR (disclosures ?& ARRAY['ingredients','allergens','seller','tax','verified_by'] AND length(btrim(name))>0))
);
CREATE INDEX variant_search ON nb.variants USING gin(to_tsvector('simple',name||' '||category));
CREATE TABLE nb.batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), variant_id uuid NOT NULL REFERENCES nb.variants, lot text NOT NULL,
 expires_at timestamptz NOT NULL, quarantined boolean NOT NULL DEFAULT false,
 on_hand integer NOT NULL CHECK(on_hand>=0), held integer NOT NULL DEFAULT 0 CHECK(held>=0 AND held<=on_hand),
 UNIQUE(variant_id,lot)
);
CREATE INDEX batch_fefo ON nb.batches(variant_id,expires_at,id);
CREATE TABLE nb.memberships (
 subject uuid NOT NULL, zone_id uuid NOT NULL REFERENCES nb.zones, role text NOT NULL
 CHECK(role IN ('partner','rider','inventory','operations','finance','support','admin')), seller_id uuid,
 FOREIGN KEY(seller_id,zone_id) REFERENCES nb.sellers(id,zone_id),
 CHECK((role='partner')=(seller_id IS NOT NULL)), UNIQUE NULLS NOT DISTINCT(subject,zone_id,role,seller_id)
);
CREATE TABLE nb.preferences (
 subject uuid PRIMARY KEY, theme text NOT NULL DEFAULT 'system' CHECK(theme IN ('system','midnight','modern')),
 marketing boolean NOT NULL DEFAULT false, transactional boolean NOT NULL DEFAULT true
);
CREATE TABLE nb.carts (subject uuid PRIMARY KEY, lines jsonb NOT NULL DEFAULT '[]', updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE nb.requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), subject uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('support','deletion','export','correction')),
 message text NOT NULL, state text NOT NULL DEFAULT 'received', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nb.orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), subject uuid NOT NULL, key uuid NOT NULL, fingerprint text NOT NULL,
 zone_id uuid NOT NULL, point_id uuid NOT NULL, FOREIGN KEY(point_id,zone_id) REFERENCES nb.points(id,zone_id),
 subtotal integer NOT NULL CHECK(subtotal>0), fee integer NOT NULL CHECK(fee>=0),
 total integer GENERATED ALWAYS AS (subtotal+fee) STORED, currency text NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
 state text NOT NULL DEFAULT 'awaiting_payment' CHECK(state IN ('awaiting_payment','expired','paid','payment_review','delivered','cancelled')),
 provider_order text UNIQUE, provider_payment text UNIQUE, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(subject,key)
);
CREATE INDEX subject_orders ON nb.orders(subject,created_at DESC);
CREATE TABLE nb.items (
 order_id uuid NOT NULL REFERENCES nb.orders, variant_id uuid NOT NULL REFERENCES nb.variants, seller_id uuid NOT NULL REFERENCES nb.sellers,
 name text NOT NULL, unit_paise integer NOT NULL CHECK(unit_paise>0), qty integer NOT NULL CHECK(qty BETWEEN 1 AND 30), PRIMARY KEY(order_id,variant_id)
);
CREATE TABLE nb.holds (
 order_id uuid NOT NULL REFERENCES nb.orders, batch_id uuid NOT NULL REFERENCES nb.batches, qty integer NOT NULL CHECK(qty>0), PRIMARY KEY(order_id,batch_id)
);
CREATE TABLE nb.groups (
 order_id uuid NOT NULL REFERENCES nb.orders, seller_id uuid NOT NULL REFERENCES nb.sellers, state text NOT NULL DEFAULT 'waiting'
 CHECK(state IN ('waiting','queued','preparing','ready','rejected')), PRIMARY KEY(order_id,seller_id)
);
CREATE TABLE nb.events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id uuid NOT NULL REFERENCES nb.orders,
 event text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nb.outbox (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id uuid NOT NULL REFERENCES nb.orders, kind text NOT NULL,
 attempts integer NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
 UNIQUE(order_id,kind)
);
CREATE TABLE nb.payment_events (
 provider_payment text PRIMARY KEY, order_id uuid NOT NULL REFERENCES nb.orders, amount bigint NOT NULL,
 currency text NOT NULL, disposition text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE nb.audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor uuid NOT NULL, action text NOT NULL, object_id uuid NOT NULL, at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE nb.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE nb.preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE nb.carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE nb.requests ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION nb.subject() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('nb.subject',true),'')::uuid
$$;
CREATE POLICY own_orders ON nb.orders FOR SELECT TO nightbite_customer USING(subject=nb.subject());
CREATE POLICY own_prefs ON nb.preferences TO nightbite_customer USING(subject=nb.subject()) WITH CHECK(subject=nb.subject());
CREATE POLICY own_cart ON nb.carts TO nightbite_customer USING(subject=nb.subject()) WITH CHECK(subject=nb.subject());
CREATE POLICY own_requests ON nb.requests TO nightbite_customer USING(subject=nb.subject()) WITH CHECK(subject=nb.subject());
GRANT SELECT ON nb.orders TO nightbite_customer;
GRANT SELECT,INSERT,UPDATE ON nb.preferences,nb.carts TO nightbite_customer;
GRANT SELECT,INSERT ON nb.requests TO nightbite_customer;
REVOKE ALL ON ALL TABLES IN SCHEMA nb FROM PUBLIC;
