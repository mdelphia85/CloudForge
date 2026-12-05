CREATE TABLE maintenance_work_order_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  work_order_id uuid NOT NULL,
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 180),
  file_data bytea NOT NULL CHECK (octet_length(file_data) BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,work_order_id,file_name),
  FOREIGN KEY (organization_id,work_order_id) REFERENCES maintenance_work_orders(organization_id,id)
);

ALTER TABLE maintenance_work_order_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance_work_order_attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY cloudforge_tenant_scope ON maintenance_work_order_attachments
  USING (organization_id=cloudforge_current_org())
  WITH CHECK (organization_id=cloudforge_current_org());

CREATE TRIGGER maintenance_attachments_immutable
  BEFORE UPDATE OR DELETE ON maintenance_work_order_attachments
  FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();
CREATE TRIGGER maintenance_attachments_no_truncate
  BEFORE TRUNCATE ON maintenance_work_order_attachments
  FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation();
