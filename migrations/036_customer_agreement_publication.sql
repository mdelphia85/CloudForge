CREATE TABLE customer_agreement_publications (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  publication integer NOT NULL CHECK (publication > 1),
  revision integer NOT NULL,
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 2 AND 2000),
  published_by uuid NOT NULL REFERENCES users(id),
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,customer_id,agreement_id,publication),
  FOREIGN KEY (organization_id,customer_id,agreement_id,revision)
    REFERENCES customer_agreement_revisions(organization_id,customer_id,agreement_id,revision)
);

ALTER TABLE customer_agreements
  ADD COLUMN portal_publication integer,
  ADD CHECK (portal_publication <= version AND (portal_publication IS NULL OR archived_at IS NULL)),
  ADD FOREIGN KEY (organization_id,customer_id,id,portal_publication)
    REFERENCES customer_agreement_publications(organization_id,customer_id,agreement_id,publication);

ALTER TABLE customer_agreement_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_agreement_publications FORCE ROW LEVEL SECURITY;
CREATE POLICY cloudforge_tenant_scope ON customer_agreement_publications
  USING (organization_id=cloudforge_current_org()) WITH CHECK (organization_id=cloudforge_current_org());
CREATE TRIGGER agreement_publication_immutable BEFORE UPDATE OR DELETE ON customer_agreement_publications
  FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();
CREATE TRIGGER agreement_publication_no_truncate BEFORE TRUNCATE ON customer_agreement_publications
  FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation();
