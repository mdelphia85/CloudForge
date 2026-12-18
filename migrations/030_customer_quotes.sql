CREATE TABLE customer_quotes (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  quote_number text NOT NULL CHECK (quote_number ~ '^[A-Z0-9][A-Z0-9._-]{1,39}$'),
  opportunity_id uuid,
  project_id uuid REFERENCES projects(id),
  current_revision integer NOT NULL CHECK (current_revision > 0),
  status text NOT NULL CHECK (status IN ('draft','approved','accepted','rejected')),
  decision_reference text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,customer_id,id),
  UNIQUE (organization_id,quote_number),
  FOREIGN KEY (organization_id,customer_id) REFERENCES customers(organization_id,id),
  FOREIGN KEY (organization_id,customer_id,opportunity_id) REFERENCES customer_opportunities(organization_id,customer_id,id),
  CHECK (project_id IS NULL OR status='accepted')
);

CREATE TABLE customer_quote_revisions (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  quote_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 200),
  status_notes text NOT NULL DEFAULT '',
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  valid_until date NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,customer_id,quote_id,revision),
  FOREIGN KEY (organization_id,customer_id,quote_id) REFERENCES customer_quotes(organization_id,customer_id,id)
);
ALTER TABLE customer_quotes ADD FOREIGN KEY (organization_id,customer_id,id,current_revision)
  REFERENCES customer_quote_revisions(organization_id,customer_id,quote_id,revision) DEFERRABLE INITIALLY DEFERRED;
CREATE TRIGGER customer_quote_revision_immutable BEFORE UPDATE OR DELETE ON customer_quote_revisions
  FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();
CREATE TRIGGER customer_quote_revision_no_truncate BEFORE TRUNCATE ON customer_quote_revisions
  FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation();

CREATE TABLE customer_quote_lines (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  quote_id uuid NOT NULL,
  revision integer NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 100),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 2 AND 250),
  quantity numeric(13,3) NOT NULL CHECK (quantity > 0),
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  discount_percent numeric(5,2) NOT NULL CHECK (discount_percent BETWEEN 0 AND 100),
  line_total numeric(27,2) GENERATED ALWAYS AS (round(quantity * unit_price * (100 - discount_percent) / 100, 2)) STORED,
  PRIMARY KEY (organization_id,customer_id,quote_id,revision,position),
  FOREIGN KEY (organization_id,customer_id,quote_id,revision)
    REFERENCES customer_quote_revisions(organization_id,customer_id,quote_id,revision)
);
CREATE TRIGGER customer_quote_line_immutable BEFORE UPDATE OR DELETE ON customer_quote_lines
  FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();
CREATE TRIGGER customer_quote_line_no_truncate BEFORE TRUNCATE ON customer_quote_lines
  FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation();

ALTER TABLE projects ADD CONSTRAINT projects_customer_reference_key UNIQUE (organization_id,customer_id,id);
ALTER TABLE customer_quotes DROP CONSTRAINT customer_quotes_project_id_fkey,
  ADD FOREIGN KEY (organization_id,customer_id,project_id) REFERENCES projects(organization_id,customer_id,id);

DO $$
DECLARE relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY['customer_quotes','customer_quote_revisions','customer_quote_lines']::regclass[]
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY cloudforge_tenant_scope ON %s USING (organization_id=cloudforge_current_org()) WITH CHECK (organization_id=cloudforge_current_org())', relation);
  END LOOP;
END;
$$;
