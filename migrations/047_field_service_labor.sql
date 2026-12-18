CREATE TABLE field_service_labor_events (
  organization_id uuid NOT NULL DEFAULT cloudforge_current_org(),
  service_job_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  technician_id uuid NOT NULL REFERENCES users(id),
  actor_id uuid NOT NULL REFERENCES users(id),
  worked_on date NOT NULL,
  minutes integer NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  hourly_rate numeric(14,4) CHECK (hourly_rate >= 0),
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  amount numeric(18,4) GENERATED ALWAYS AS (
    round(minutes::numeric * hourly_rate / 60,4)
  ) STORED,
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 500),
  reverses_id uuid,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 128),
  request_sha256 text NOT NULL CHECK (request_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,service_job_id,id),
  UNIQUE (organization_id,service_job_id,idempotency_key),
  UNIQUE (organization_id,service_job_id,reverses_id),
  FOREIGN KEY (organization_id,service_job_id) REFERENCES field_service_jobs(organization_id,id),
  FOREIGN KEY (organization_id,service_job_id,reverses_id)
    REFERENCES field_service_labor_events(organization_id,service_job_id,id),
  CHECK ((currency IS NULL)=(hourly_rate IS NULL))
);

CREATE INDEX field_service_labor_events_page
  ON field_service_labor_events(organization_id,service_job_id,created_at DESC,id DESC);

ALTER TABLE field_service_labor_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE field_service_labor_events FORCE ROW LEVEL SECURITY;
CREATE POLICY cloudforge_tenant_scope ON field_service_labor_events
  USING (organization_id=cloudforge_current_org()) WITH CHECK (organization_id=cloudforge_current_org());
CREATE FUNCTION require_matching_field_labor_reversal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reverses_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM field_service_labor_events original
    WHERE (original.organization_id,original.service_job_id,original.id)=(NEW.organization_id,NEW.service_job_id,NEW.reverses_id)
      AND original.reverses_id IS NULL
      AND (original.technician_id,original.worked_on,original.minutes,original.hourly_rate,original.currency)
        IS NOT DISTINCT FROM (NEW.technician_id,NEW.worked_on,NEW.minutes,NEW.hourly_rate,NEW.currency)
  ) THEN
    RAISE EXCEPTION 'A labor reversal must match its original entry.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER field_service_labor_reversal
  BEFORE INSERT ON field_service_labor_events FOR EACH ROW EXECUTE FUNCTION require_matching_field_labor_reversal();
CREATE TRIGGER field_service_labor_immutable
  BEFORE UPDATE OR DELETE ON field_service_labor_events FOR EACH ROW EXECUTE FUNCTION reject_event_mutation();
CREATE TRIGGER field_service_labor_no_truncate
  BEFORE TRUNCATE ON field_service_labor_events FOR EACH STATEMENT EXECUTE FUNCTION reject_event_mutation();
