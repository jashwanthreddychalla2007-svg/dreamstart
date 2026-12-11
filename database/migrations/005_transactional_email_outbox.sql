ALTER TABLE nb.outbox
  ADD COLUMN claim_token uuid,
  ADD COLUMN claimed_at timestamptz,
  ADD COLUMN last_error text,
  ADD COLUMN dead_at timestamptz;

CREATE INDEX outbox_ready ON nb.outbox(available_at,id)
  WHERE completed_at IS NULL AND dead_at IS NULL;

ALTER TABLE nb.notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_notifications ON nb.notifications FOR SELECT TO nightbite_customer
  USING (subject=nb.subject());
GRANT SELECT ON nb.notifications TO nightbite_customer;
