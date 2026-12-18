-- Independent callers can legitimately reuse an idempotency key in different
-- organizations. Retain duplicate protection within each organization's stock.
ALTER TABLE inventory_movements
  ADD CONSTRAINT inventory_movements_org_idempotency_unique UNIQUE (organization_id, idempotency_key);

ALTER TABLE inventory_movements
  DROP CONSTRAINT inventory_movements_idempotency_key_key;
