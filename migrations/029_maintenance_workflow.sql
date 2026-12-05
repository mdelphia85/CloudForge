-- Existing scheduled work and preventive scheduler output retain their lifecycle.
ALTER TABLE equipment_alarms ADD CONSTRAINT equipment_alarms_scope_asset_key UNIQUE (organization_id,asset_id,id);
ALTER TABLE maintenance_work_orders
  DROP CONSTRAINT maintenance_work_orders_status_check,
  DROP CONSTRAINT maintenance_work_orders_work_type_check,
  ADD COLUMN controlled_workflow boolean NOT NULL DEFAULT false,
  ADD COLUMN intake_key text,
  ADD COLUMN intake_sha256 text,
  ADD COLUMN scheduled_start_at timestamptz,
  ADD COLUMN scheduled_end_at timestamptz,
  ADD COLUMN completed_by uuid REFERENCES users(id),
  ADD COLUMN verified_by uuid REFERENCES users(id),
  ADD COLUMN verified_at timestamptz,
  ADD COLUMN source_alarm_id uuid,
  ADD COLUMN completion_notes text NOT NULL DEFAULT '',
  ADD CONSTRAINT maintenance_work_order_types CHECK (
    work_type IN ('preventive','corrective','predictive','condition','emergency','inspection','calibration','repair','installation','upgrade','customer_service')
  ),
  ADD CONSTRAINT maintenance_work_order_status_lifecycle CHECK (
    status IN ('scheduled','in_progress','completed','closed','cancelled')
    OR (controlled_workflow AND status IN ('requested','under_review','approved','planned','assigned','awaiting_parts','awaiting_approval','on_hold','verified'))
  ),
  ADD CHECK (
    (scheduled_start_at IS NULL AND scheduled_end_at IS NULL)
    OR (scheduled_start_at IS NOT NULL AND scheduled_end_at IS NOT NULL AND scheduled_end_at > scheduled_start_at)
  ),
  ADD CHECK ((intake_key IS NULL AND intake_sha256 IS NULL)
    OR (controlled_workflow AND intake_key IS NOT NULL AND intake_sha256 ~ '^[0-9a-f]{64}$' AND intake_sha256 IS NOT NULL)),
  ADD CHECK ((verified_by IS NULL) = (verified_at IS NULL)),
  ADD CHECK (status <> 'verified' OR (verified_by IS NOT NULL AND completed_at IS NOT NULL)),
  ADD CHECK (NOT controlled_workflow OR status <> 'closed' OR verified_by IS NOT NULL);
ALTER TABLE maintenance_work_orders
  ADD FOREIGN KEY (organization_id,asset_id,source_alarm_id) REFERENCES equipment_alarms(organization_id,asset_id,id),
  ADD CHECK (source_alarm_id IS NULL OR (controlled_workflow AND work_type='condition'));
CREATE UNIQUE INDEX maintenance_work_order_request_key_idx
  ON maintenance_work_orders (organization_id,created_by,intake_key) WHERE intake_key IS NOT NULL;
CREATE UNIQUE INDEX maintenance_work_order_source_alarm_idx
  ON maintenance_work_orders (organization_id,source_alarm_id) WHERE source_alarm_id IS NOT NULL;
CREATE INDEX maintenance_work_order_window_idx
  ON maintenance_work_orders (organization_id,scheduled_start_at,scheduled_end_at) WHERE scheduled_start_at IS NOT NULL;

ALTER TABLE maintenance_work_order_events DROP CONSTRAINT maintenance_work_order_events_event_type_check;
ALTER TABLE maintenance_work_order_events ADD CHECK (event_type IN (
  'created','assigned','started','checklist_updated','part_issued','part_returned','completed','closed','cancelled',
  'reviewed','approved','planned','scheduled','awaiting_parts','awaiting_approval','on_hold','verified'
));
