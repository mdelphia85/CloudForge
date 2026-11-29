-- Tenant-facing equipment history can only read events in its transaction's
-- authenticated organization. Unscoped authentication and control-plane
-- actions legitimately append events, including anonymous platform events.
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;

CREATE POLICY cloudforge_tenant_audit_read ON audit_events FOR SELECT
  USING (organization_id = NULLIF(current_setting('cloudforge.organization_id', true), '')::uuid);

CREATE POLICY cloudforge_audit_append ON audit_events FOR INSERT
  WITH CHECK (true);
