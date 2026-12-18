ALTER TABLE field_service_updates
  ADD COLUMN idempotency_key text CHECK (length(idempotency_key) BETWEEN 8 AND 128);

CREATE UNIQUE INDEX field_service_updates_job_retry_idx
  ON field_service_updates(organization_id, service_job_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
