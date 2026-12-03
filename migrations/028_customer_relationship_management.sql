-- Customer identity is tenant-scoped. Legacy project and equipment labels
-- remain available for explicit, audited reconciliation by an administrator.
CREATE TABLE customers (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org() REFERENCES organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{1,39}$'),
  company_name text NOT NULL CHECK (length(btrim(company_name)) BETWEEN 2 AND 160),
  legal_name text NOT NULL DEFAULT '',
  trading_name text NOT NULL DEFAULT '',
  classification text NOT NULL DEFAULT '',
  industry text NOT NULL DEFAULT '',
  website text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'prospective' CHECK (status IN ('prospective','active','inactive','archived')),
  owner_user_id uuid REFERENCES users(id),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,code)
);
CREATE INDEX customers_org_status_code_idx ON customers (organization_id,status,code);

CREATE TABLE customer_facilities (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{1,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 160),
  address_kind text NOT NULL DEFAULT 'service' CHECK (address_kind IN ('service','billing','shipping')),
  street text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  region text NOT NULL DEFAULT '',
  postal_code text NOT NULL DEFAULT '',
  country text NOT NULL DEFAULT '',
  operating_hours text NOT NULL DEFAULT '',
  access_requirements text NOT NULL DEFAULT '',
  safety_requirements text NOT NULL DEFAULT '',
  archived_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (organization_id,customer_id,id),
  UNIQUE (organization_id,customer_id,code),
  FOREIGN KEY (organization_id,customer_id) REFERENCES customers(organization_id,id)
);

CREATE TABLE customer_contacts (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  facility_id uuid,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 160),
  job_title text NOT NULL DEFAULT '',
  contact_role text NOT NULL DEFAULT 'general' CHECK (contact_role IN ('primary','technical','purchasing','billing','general')),
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  preferences text NOT NULL DEFAULT '',
  archived_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (organization_id,customer_id,id),
  FOREIGN KEY (organization_id,customer_id) REFERENCES customers(organization_id,id),
  FOREIGN KEY (organization_id,customer_id,facility_id) REFERENCES customer_facilities(organization_id,customer_id,id)
);
CREATE UNIQUE INDEX customer_contact_email_idx ON customer_contacts (organization_id,customer_id,lower(email)) WHERE email <> '';
CREATE UNIQUE INDEX customer_contact_primary_idx ON customer_contacts (organization_id,customer_id) WHERE contact_role='primary' AND archived_at IS NULL;

CREATE TABLE customer_opportunities (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 200),
  stage text NOT NULL DEFAULT 'lead' CHECK (stage IN ('lead','contact','qualified','discovery','demonstration','proposal','negotiation','won','lost')),
  estimated_value numeric(14,2) CHECK (estimated_value IS NULL OR estimated_value >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  expected_close date,
  follow_up date,
  loss_reason text NOT NULL DEFAULT '',
  assigned_to uuid REFERENCES users(id),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (organization_id,customer_id,id),
  FOREIGN KEY (organization_id,customer_id) REFERENCES customers(organization_id,id),
  CHECK (stage<>'lost' OR length(btrim(loss_reason)) BETWEEN 2 AND 500)
);
CREATE INDEX customer_opportunity_stage_idx ON customer_opportunities (organization_id,stage,expected_close);

CREATE TABLE customer_activities (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  contact_id uuid,
  opportunity_id uuid,
  kind text NOT NULL CHECK (kind IN ('note','meeting','call','email','inquiry','service_request','follow_up')),
  summary text NOT NULL CHECK (length(btrim(summary)) BETWEEN 2 AND 2000),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES users(id),
  PRIMARY KEY (organization_id,customer_id,id),
  FOREIGN KEY (organization_id,customer_id) REFERENCES customers(organization_id,id),
  FOREIGN KEY (organization_id,customer_id,contact_id) REFERENCES customer_contacts(organization_id,customer_id,id),
  FOREIGN KEY (organization_id,customer_id,opportunity_id) REFERENCES customer_opportunities(organization_id,customer_id,id)
);
CREATE INDEX customer_activity_recent_idx ON customer_activities (organization_id,customer_id,occurred_at DESC,id);
CREATE TRIGGER customer_activity_immutable BEFORE UPDATE OR DELETE ON customer_activities
FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();
CREATE TRIGGER customer_activity_no_truncate BEFORE TRUNCATE ON customer_activities
FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation();

ALTER TABLE projects ADD COLUMN customer_id uuid,
  ADD FOREIGN KEY (organization_id,customer_id) REFERENCES customers(organization_id,id);
CREATE INDEX projects_customer_scope_idx ON projects (organization_id,customer_id,code) WHERE customer_id IS NOT NULL;
ALTER TABLE engineering_assets ADD COLUMN customer_id uuid, ADD COLUMN customer_facility_id uuid,
  ADD FOREIGN KEY (organization_id,customer_id) REFERENCES customers(organization_id,id),
  ADD FOREIGN KEY (organization_id,customer_id,customer_facility_id) REFERENCES customer_facilities(organization_id,customer_id,id),
  ADD CHECK (customer_facility_id IS NULL OR customer_id IS NOT NULL);
CREATE INDEX equipment_customer_scope_idx ON engineering_assets (organization_id,customer_id,asset_tag) WHERE customer_id IS NOT NULL;

DO $$
DECLARE relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY['customers','customer_facilities','customer_contacts','customer_opportunities','customer_activities']::regclass[]
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY cloudforge_tenant_scope ON %s USING (organization_id=cloudforge_current_org()) WITH CHECK (organization_id=cloudforge_current_org())', relation);
  END LOOP;
END;
$$;
