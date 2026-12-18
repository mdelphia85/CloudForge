ALTER TABLE customer_quote_revisions ADD COLUMN portal_terms text
  CHECK (length(btrim(portal_terms)) BETWEEN 2 AND 4000);

CREATE TABLE customer_quote_publications (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  quote_id uuid NOT NULL,
  revision integer NOT NULL,
  published_by uuid NOT NULL REFERENCES users(id),
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,customer_id,quote_id,revision),
  FOREIGN KEY (organization_id,customer_id,quote_id,revision)
    REFERENCES customer_quote_revisions(organization_id,customer_id,quote_id,revision)
);

ALTER TABLE customer_quotes
  ADD COLUMN portal_revision integer,
  ADD CHECK (portal_revision IS NULL OR (portal_revision=current_revision AND status<>'draft')),
  ADD FOREIGN KEY (organization_id,customer_id,id,portal_revision)
    REFERENCES customer_quote_publications(organization_id,customer_id,quote_id,revision);

CREATE INDEX customer_quotes_portal_list ON customer_quotes(organization_id,customer_id,quote_number)
  WHERE portal_revision IS NOT NULL;

CREATE TABLE customer_quote_portal_decisions (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  quote_id uuid NOT NULL,
  revision integer NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES users(id),
  outcome text NOT NULL CHECK (outcome IN ('accepted','rejected')),
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,customer_id,quote_id,revision),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,customer_id,quote_id,revision)
    REFERENCES customer_quote_publications(organization_id,customer_id,quote_id,revision)
);

DO $$
DECLARE relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY['customer_quote_publications','customer_quote_portal_decisions']::regclass[]
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY cloudforge_tenant_scope ON %s USING (organization_id=cloudforge_current_org()) WITH CHECK (organization_id=cloudforge_current_org())',relation);
    EXECUTE format('CREATE TRIGGER quote_portal_immutable BEFORE UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION reject_event_mutation()',relation);
    EXECUTE format('CREATE TRIGGER quote_portal_no_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation()',relation);
  END LOOP;
END;
$$;
