ALTER TABLE inventory_reservations
  ADD COLUMN maintenance_work_order_id uuid,
  ADD CONSTRAINT inventory_reservations_maintenance_scope_fk
    FOREIGN KEY (organization_id, maintenance_work_order_id)
    REFERENCES maintenance_work_orders(organization_id,id) ON DELETE RESTRICT,
  DROP CONSTRAINT inventory_reservations_check1,
  ADD CONSTRAINT inventory_reservations_one_target CHECK (
    num_nonnulls(project_id, production_job_id, field_service_job_id, maintenance_work_order_id) = 1
  );

CREATE INDEX inventory_reservations_maintenance_idx
  ON inventory_reservations(organization_id,maintenance_work_order_id,created_at,id)
  WHERE maintenance_work_order_id IS NOT NULL;

ALTER TABLE maintenance_work_order_events DROP CONSTRAINT maintenance_work_order_events_event_type_check;
ALTER TABLE maintenance_work_order_events ADD CHECK (event_type IN (
  'created','assigned','started','checklist_updated','part_issued','part_returned','completed','closed','cancelled',
  'reviewed','approved','planned','scheduled','awaiting_parts','awaiting_approval','on_hold','verified',
  'part_reserved','part_reservation_released','parts_requested'
));

ALTER TABLE purchase_requests
  ADD COLUMN maintenance_work_order_id uuid,
  ADD COLUMN maintenance_request_key text,
  ADD CONSTRAINT purchase_requests_maintenance_scope_fk
    FOREIGN KEY (organization_id,maintenance_work_order_id) REFERENCES maintenance_work_orders(organization_id,id),
  ADD CHECK ((maintenance_work_order_id IS NULL) = (maintenance_request_key IS NULL));

CREATE UNIQUE INDEX purchase_requests_maintenance_request_once
  ON purchase_requests(organization_id,maintenance_work_order_id,maintenance_request_key)
  WHERE maintenance_work_order_id IS NOT NULL;

ALTER TABLE purchase_orders
  ADD COLUMN purchase_request_id uuid,
  ADD COLUMN purchase_request_order_sha256 text,
  ADD CONSTRAINT purchase_orders_request_scope_fk
    FOREIGN KEY (organization_id,purchase_request_id) REFERENCES purchase_requests(organization_id,id),
  ADD CHECK ((purchase_request_id IS NULL AND purchase_request_order_sha256 IS NULL)
          OR (purchase_request_id IS NOT NULL AND purchase_request_order_sha256 IS NOT NULL
              AND purchase_request_order_sha256 ~ '^[0-9a-f]{64}$'));

CREATE UNIQUE INDEX purchase_orders_one_active_request
  ON purchase_orders(organization_id,purchase_request_id)
  WHERE purchase_request_id IS NOT NULL AND status<>'cancelled';
