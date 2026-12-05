CREATE TABLE customer_agreements (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{1,39}$'),
  kind text NOT NULL CHECK (kind IN ('contract','service','maintenance','warranty')),
  current_revision integer NOT NULL DEFAULT 1 CHECK (current_revision > 0),
  approved_revision integer CHECK (approved_revision BETWEEN 1 AND current_revision),
  archived_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (organization_id,customer_id,id),
  UNIQUE (organization_id,customer_id,code),
  FOREIGN KEY (organization_id,customer_id) REFERENCES customers(organization_id,id)
);

CREATE TABLE customer_agreement_revisions (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 160),
  effective_on date NOT NULL,
  expires_on date NOT NULL CHECK (expires_on >= effective_on),
  renew_on date CHECK (renew_on BETWEEN effective_on AND expires_on),
  coverage text NOT NULL CHECK (length(coverage) BETWEEN 1 AND 4000),
  response_commitment text NOT NULL CHECK (length(response_commitment) <= 1000),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,customer_id,agreement_id,revision),
  FOREIGN KEY (organization_id,customer_id,agreement_id) REFERENCES customer_agreements(organization_id,customer_id,id)
);

ALTER TABLE customer_agreements
  ADD FOREIGN KEY (organization_id,customer_id,id,current_revision)
    REFERENCES customer_agreement_revisions(organization_id,customer_id,agreement_id,revision) DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY (organization_id,customer_id,id,approved_revision)
    REFERENCES customer_agreement_revisions(organization_id,customer_id,agreement_id,revision) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE customer_agreement_coverage (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  revision integer NOT NULL,
  facility_id uuid,
  asset_id uuid,
  CHECK (num_nonnulls(facility_id,asset_id)=1),
  UNIQUE NULLS NOT DISTINCT (organization_id,customer_id,agreement_id,revision,facility_id,asset_id),
  FOREIGN KEY (organization_id,customer_id,agreement_id,revision)
    REFERENCES customer_agreement_revisions(organization_id,customer_id,agreement_id,revision),
  FOREIGN KEY (organization_id,customer_id,facility_id) REFERENCES customer_facilities(organization_id,customer_id,id),
  FOREIGN KEY (organization_id,customer_id,asset_id) REFERENCES engineering_assets(organization_id,customer_id,id)
);

CREATE INDEX customer_agreement_coverage_facility_idx ON customer_agreement_coverage(organization_id,customer_id,facility_id) WHERE facility_id IS NOT NULL;
CREATE INDEX customer_agreement_coverage_asset_idx ON customer_agreement_coverage(organization_id,customer_id,asset_id) WHERE asset_id IS NOT NULL;

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['customer_agreements','customer_agreement_revisions','customer_agreement_coverage'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',target);
    EXECUTE format('CREATE POLICY cloudforge_tenant_scope ON %I USING (organization_id=cloudforge_current_org()) WITH CHECK (organization_id=cloudforge_current_org())',target);
  END LOOP;
  FOREACH target IN ARRAY ARRAY['customer_agreement_revisions','customer_agreement_coverage'] LOOP
    EXECUTE format('CREATE TRIGGER agreement_history_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_event_mutation()',target);
    EXECUTE format('CREATE TRIGGER agreement_history_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation()',target);
  END LOOP;
END $$;
