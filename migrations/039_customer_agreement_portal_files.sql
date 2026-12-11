ALTER TABLE customer_agreement_publications
  ADD UNIQUE (organization_id,customer_id,agreement_id,publication,revision);
ALTER TABLE customer_agreement_attachments
  ADD UNIQUE (organization_id,customer_id,agreement_id,revision,id);

CREATE TABLE customer_agreement_portal_files (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  publication integer NOT NULL,
  revision integer NOT NULL,
  attachment_id uuid NOT NULL,
  PRIMARY KEY (organization_id,customer_id,agreement_id,publication,attachment_id),
  FOREIGN KEY (organization_id,customer_id,agreement_id,publication,revision)
    REFERENCES customer_agreement_publications(organization_id,customer_id,agreement_id,publication,revision),
  FOREIGN KEY (organization_id,customer_id,agreement_id,revision,attachment_id)
    REFERENCES customer_agreement_attachments(organization_id,customer_id,agreement_id,revision,id)
);

ALTER TABLE customer_agreement_portal_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_agreement_portal_files FORCE ROW LEVEL SECURITY;
CREATE POLICY cloudforge_tenant_scope ON customer_agreement_portal_files
  USING (organization_id=cloudforge_current_org())
  WITH CHECK (organization_id=cloudforge_current_org());

CREATE FUNCTION guard_agreement_portal_file_publication()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM customer_agreements
    WHERE (organization_id,customer_id,id)=(NEW.organization_id,NEW.customer_id,NEW.agreement_id)
      AND version+1=NEW.publication AND approved_revision=NEW.revision AND archived_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Documents can only be selected during agreement publication' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agreement_portal_file_publish_only BEFORE INSERT ON customer_agreement_portal_files
  FOR EACH ROW EXECUTE FUNCTION guard_agreement_portal_file_publication();
CREATE TRIGGER agreement_portal_files_immutable BEFORE UPDATE OR DELETE ON customer_agreement_portal_files
  FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();
CREATE TRIGGER agreement_portal_files_no_truncate BEFORE TRUNCATE ON customer_agreement_portal_files
  FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation();
