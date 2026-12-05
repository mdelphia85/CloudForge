-- Tenant-scoped procedures have a stable identity and separately controlled revisions.
CREATE OR REPLACE FUNCTION cloudforge_current_org() RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
  SELECT NULLIF(current_setting('cloudforge.organization_id', true), '')::uuid
$$;

CREATE TABLE sop_procedures (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org() REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  identifier text NOT NULL CHECK (length(identifier) BETWEEN 2 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, identifier)
);

CREATE TABLE sop_revisions (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  procedure_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  edit_version integer NOT NULL DEFAULT 1,
  title text NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  category text NOT NULL DEFAULT '',
  department text NOT NULL DEFAULT '',
  asset_id uuid,
  project_id uuid,
  maintenance_order_id uuid,
  production_job_id uuid,
  engineering_document_id uuid,
  service_job_id uuid,
  content jsonb NOT NULL,
  change_summary text NOT NULL DEFAULT '',
  is_template boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','review','approved','published','rejected','superseded','archived')),
  effective_date date,
  author_id uuid NOT NULL REFERENCES users(id),
  submitted_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, procedure_id, revision),
  FOREIGN KEY (organization_id, procedure_id) REFERENCES sop_procedures(organization_id, id),
  FOREIGN KEY (organization_id, asset_id) REFERENCES engineering_assets(organization_id, id),
  FOREIGN KEY (organization_id, project_id) REFERENCES projects(organization_id, id),
  FOREIGN KEY (organization_id, maintenance_order_id) REFERENCES maintenance_work_orders(organization_id, id),
  FOREIGN KEY (organization_id, production_job_id) REFERENCES production_jobs(organization_id, id),
  FOREIGN KEY (organization_id, engineering_document_id) REFERENCES engineering_documents(organization_id, id),
  FOREIGN KEY (organization_id, service_job_id) REFERENCES field_service_jobs(organization_id, id)
);

CREATE UNIQUE INDEX sop_one_open_revision ON sop_revisions(organization_id, procedure_id)
WHERE status IN ('draft','review','approved');
CREATE UNIQUE INDEX sop_one_published_revision ON sop_revisions(organization_id, procedure_id)
WHERE status = 'published';
CREATE INDEX sop_asset_retrieval ON sop_revisions(organization_id, asset_id, status);

CREATE TABLE sop_attachments (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  revision_id uuid NOT NULL,
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 180),
  file_data bytea NOT NULL CHECK (octet_length(file_data) BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, revision_id, file_name),
  FOREIGN KEY (organization_id, revision_id) REFERENCES sop_revisions(organization_id, id)
);
CREATE TRIGGER sop_attachment_immutable BEFORE UPDATE OR DELETE ON sop_attachments
FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();

CREATE TABLE sop_acknowledgements (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  revision_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, revision_id, user_id),
  FOREIGN KEY (organization_id, revision_id) REFERENCES sop_revisions(organization_id, id)
);
CREATE TRIGGER sop_acknowledgement_immutable BEFORE UPDATE OR DELETE ON sop_acknowledgements
FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();

DO $$
DECLARE relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY['sop_procedures','sop_revisions','sop_attachments','sop_acknowledgements']::regclass[]
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY cloudforge_tenant_scope ON %s USING (organization_id=cloudforge_current_org()) WITH CHECK (organization_id=cloudforge_current_org())', relation);
  END LOOP;
END;
$$;

CREATE FUNCTION guard_sop_revision_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'SOP revisions are retained';
  END IF;
  IF OLD.status<>'draft' AND
    (to_jsonb(OLD) - ARRAY['status','edit_version','updated_at']) IS DISTINCT FROM
    (to_jsonb(NEW) - ARRAY['status','edit_version','updated_at']) THEN
    RAISE EXCEPTION 'Submitted SOP revision content is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sop_revision_history BEFORE UPDATE OR DELETE ON sop_revisions
FOR EACH ROW EXECUTE FUNCTION guard_sop_revision_history();
