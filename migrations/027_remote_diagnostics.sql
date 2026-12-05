-- Opt-in is per asset. Approval grants access to stored CloudForge records only.
CREATE TABLE diagnostic_settings (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  asset_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id, asset_id),
  FOREIGN KEY (organization_id, asset_id) REFERENCES engineering_assets(organization_id, id)
);

CREATE TABLE diagnostic_requests (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL,
  requester_id uuid NOT NULL REFERENCES users(id),
  scope text NOT NULL CHECK (scope IN ('read_only','elevated')),
  purpose text NOT NULL CHECK (length(purpose) BETWEEN 5 AND 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id),
  expires_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, asset_id) REFERENCES diagnostic_settings(organization_id, asset_id),
  CHECK (decided_by IS NULL OR decided_by <> requester_id),
  CHECK (status <> 'approved' OR (decided_by IS NOT NULL AND expires_at IS NOT NULL))
);
CREATE INDEX diagnostic_requests_asset ON diagnostic_requests(organization_id, asset_id, status, expires_at);
CREATE INDEX diagnostic_requests_actor ON diagnostic_requests(organization_id, requester_id, created_at DESC);

CREATE TABLE diagnostic_notes (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  author_id uuid NOT NULL REFERENCES users(id),
  notes text NOT NULL CHECK (length(notes) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, request_id) REFERENCES diagnostic_requests(organization_id, id)
);
CREATE TRIGGER diagnostic_note_immutable BEFORE UPDATE OR DELETE ON diagnostic_notes
FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();

DO $$
DECLARE relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY['diagnostic_settings','diagnostic_requests','diagnostic_notes']::regclass[]
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY cloudforge_tenant_scope ON %s USING (organization_id=cloudforge_current_org()) WITH CHECK (organization_id=cloudforge_current_org())', relation);
  END LOOP;
END;
$$;
