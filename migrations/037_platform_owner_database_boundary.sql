-- The runtime role needs to lock existing owner records while it authorizes
-- control-plane requests. Only the database owner may change those records
-- or add owner-grant audit entries, even when a runtime role has table grants.
CREATE FUNCTION guard_platform_owner_database_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_database
     WHERE datname = current_database() AND pg_has_role(current_user, datdba, 'USAGE')
  ) THEN
    RAISE EXCEPTION 'Platform grants require the database owner role' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER platform_owners_database_role
  BEFORE INSERT OR UPDATE OR DELETE ON platform_owners
  FOR EACH ROW EXECUTE FUNCTION guard_platform_owner_database_role();

CREATE TRIGGER platform_owners_truncate_database_role
  BEFORE TRUNCATE ON platform_owners
  FOR EACH STATEMENT EXECUTE FUNCTION guard_platform_owner_database_role();

CREATE TRIGGER platform_owner_audit_database_role
  BEFORE INSERT ON platform_owner_events
  FOR EACH ROW EXECUTE FUNCTION guard_platform_owner_database_role();
