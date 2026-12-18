ALTER TABLE engineering_assets
  ADD COLUMN diagnostic_scope_revision bigint NOT NULL DEFAULT 0 CHECK (diagnostic_scope_revision >= 0),
  ADD COLUMN diagnostic_scope_started_at timestamptz;

CREATE FUNCTION set_diagnostic_asset_scope_revision()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.diagnostic_scope_revision := OLD.diagnostic_scope_revision;
  NEW.diagnostic_scope_started_at := OLD.diagnostic_scope_started_at;
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id OR
     (NEW.status IS DISTINCT FROM OLD.status AND (NEW.status='retired' OR OLD.status='retired')) THEN
    NEW.diagnostic_scope_revision := OLD.diagnostic_scope_revision + 1;
    NEW.diagnostic_scope_started_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER diagnostic_asset_scope_revision BEFORE UPDATE ON engineering_assets
  FOR EACH ROW EXECUTE FUNCTION set_diagnostic_asset_scope_revision();

ALTER TABLE diagnostic_settings ADD COLUMN asset_scope_revision bigint;

ALTER TABLE diagnostic_requests
  ADD COLUMN asset_scope_revision bigint CHECK (asset_scope_revision >= 0),
  ADD COLUMN customer_id_at_request uuid,
  ADD CHECK (asset_scope_revision IS NOT NULL OR customer_id_at_request IS NULL),
  ADD FOREIGN KEY (organization_id,customer_id_at_request) REFERENCES customers(organization_id,id);

CREATE INDEX diagnostic_requests_customer_history
  ON diagnostic_requests(organization_id,customer_id_at_request,created_at DESC)
  WHERE customer_id_at_request IS NOT NULL;

CREATE FUNCTION protect_diagnostic_request_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.organization_id,NEW.id,NEW.asset_id,NEW.requester_id,NEW.scope,NEW.asset_scope_revision,NEW.customer_id_at_request) IS DISTINCT FROM
     (OLD.organization_id,OLD.id,OLD.asset_id,OLD.requester_id,OLD.scope,OLD.asset_scope_revision,OLD.customer_id_at_request) THEN
    RAISE EXCEPTION 'The diagnostic approval scope is immutable' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER diagnostic_request_scope_immutable BEFORE UPDATE ON diagnostic_requests
  FOR EACH ROW EXECUTE FUNCTION protect_diagnostic_request_scope();
