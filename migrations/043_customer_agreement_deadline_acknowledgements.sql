CREATE TABLE customer_agreement_deadline_acknowledgements (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  revision integer NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('renewal','expiration')),
  acknowledged_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,user_id,customer_id,agreement_id,revision,kind),
  FOREIGN KEY (organization_id,customer_id,agreement_id,revision)
    REFERENCES customer_agreement_revisions(organization_id,customer_id,agreement_id,revision)
);

ALTER TABLE customer_agreement_deadline_acknowledgements ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_agreement_deadline_acknowledgements FORCE ROW LEVEL SECURITY;
CREATE POLICY cloudforge_tenant_scope ON customer_agreement_deadline_acknowledgements
  USING (organization_id=cloudforge_current_org()) WITH CHECK (organization_id=cloudforge_current_org());

CREATE TRIGGER agreement_deadline_history_immutable BEFORE UPDATE OR DELETE ON customer_agreement_deadline_acknowledgements
  FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();
CREATE TRIGGER agreement_deadline_history_no_truncate BEFORE TRUNCATE ON customer_agreement_deadline_acknowledgements
  FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation();
