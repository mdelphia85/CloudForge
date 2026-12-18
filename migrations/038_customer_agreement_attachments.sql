CREATE TABLE customer_agreement_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  revision integer NOT NULL,
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 180),
  file_data bytea NOT NULL CHECK (octet_length(file_data) BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,customer_id,agreement_id,revision,file_name),
  FOREIGN KEY (organization_id,customer_id,agreement_id,revision)
    REFERENCES customer_agreement_revisions(organization_id,customer_id,agreement_id,revision)
);

ALTER TABLE customer_agreement_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_agreement_attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY cloudforge_tenant_scope ON customer_agreement_attachments
  USING (organization_id=cloudforge_current_org())
  WITH CHECK (organization_id=cloudforge_current_org());

CREATE FUNCTION guard_agreement_revision_attachment()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM 1 FROM customer_agreements
    WHERE (organization_id,customer_id,id)=(NEW.organization_id,NEW.customer_id,NEW.agreement_id)
      AND current_revision=NEW.revision AND approved_revision IS DISTINCT FROM NEW.revision
      AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attachments require the current unapproved agreement revision' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agreement_attachment_draft_only BEFORE INSERT ON customer_agreement_attachments
  FOR EACH ROW EXECUTE FUNCTION guard_agreement_revision_attachment();
CREATE TRIGGER agreement_attachments_immutable BEFORE UPDATE OR DELETE ON customer_agreement_attachments
  FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();
CREATE TRIGGER agreement_attachments_no_truncate BEFORE TRUNCATE ON customer_agreement_attachments
  FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation();
