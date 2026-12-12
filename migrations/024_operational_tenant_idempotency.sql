-- Caller-supplied replay keys belong to the organization, just as stock
-- movement keys do. The old global constraints already excluded duplicates.
DO $$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'production_events', 'purchase_receipts', 'inventory_reservations',
    'production_downtime', 'field_service_parts', 'maintenance_work_order_parts',
    'maintenance_work_order_cost_events', 'asset_downtime_events'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (organization_id, idempotency_key), DROP CONSTRAINT %I',
      relation_name, relation_name || '_org_idempotency_unique', relation_name || '_idempotency_key_key'
    );
  END LOOP;
END;
$$;

-- Legacy field installations without an idempotency key remain valid.
CREATE UNIQUE INDEX field_program_installs_org_idempotency_idx
  ON field_program_installs(organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
DROP INDEX field_program_installs_idempotency_idx;
