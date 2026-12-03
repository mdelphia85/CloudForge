-- A customer account is permanently distinct from a workforce account.
ALTER TABLE users ADD COLUMN account_kind text NOT NULL DEFAULT 'staff'
  CHECK (account_kind IN ('staff','customer'));

CREATE FUNCTION reject_account_kind_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.account_kind IS DISTINCT FROM OLD.account_kind THEN
    RAISE EXCEPTION 'Account kind cannot be modified' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER users_account_kind_immutable
  BEFORE UPDATE OF account_kind ON users FOR EACH ROW EXECUTE FUNCTION reject_account_kind_change();

ALTER TABLE organization_invitations ADD COLUMN customer_id uuid,
  ADD FOREIGN KEY (organization_id,customer_id) REFERENCES customers(organization_id,id),
  ADD CHECK (customer_id IS NULL OR role='viewer');

CREATE TABLE customer_portal_accounts (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  customer_id uuid NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  FOREIGN KEY (organization_id,user_id) REFERENCES organization_memberships(organization_id,user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,customer_id) REFERENCES customers(organization_id,id)
);
CREATE INDEX customer_portal_accounts_customer_idx ON customer_portal_accounts(organization_id,customer_id);
ALTER TABLE customer_portal_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_portal_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY cloudforge_tenant_scope ON customer_portal_accounts
  USING (organization_id=cloudforge_current_org())
  WITH CHECK (organization_id=cloudforge_current_org());

ALTER TABLE field_service_jobs ADD COLUMN portal_customer_id uuid, ADD COLUMN portal_request_key text, ADD COLUMN portal_request_sha256 text,
  ADD FOREIGN KEY (organization_id,portal_customer_id) REFERENCES customers(organization_id,id),
  ADD CHECK ((portal_customer_id IS NULL) = (portal_request_key IS NULL)),
  ADD CHECK ((portal_request_key IS NULL) = (portal_request_sha256 IS NULL)),
  ADD CHECK (portal_request_sha256 ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX field_service_portal_request_idx
  ON field_service_jobs (organization_id,portal_customer_id,created_by,portal_request_key)
  WHERE portal_request_key IS NOT NULL;
