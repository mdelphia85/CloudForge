ALTER TABLE field_service_jobs
  DROP CONSTRAINT field_service_jobs_status_check,
  ADD CONSTRAINT field_service_jobs_status_check
    CHECK (status IN ('open','scheduled','in_progress','completed','closed')),
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN closed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  ADD CONSTRAINT field_service_jobs_closure_evidence
    CHECK (
      (status = 'closed' AND closed_at IS NOT NULL AND closed_by IS NOT NULL) OR
      (status <> 'closed' AND closed_at IS NULL AND closed_by IS NULL)
    );
