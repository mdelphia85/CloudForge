ALTER TABLE engineering_assets ADD CONSTRAINT engineering_assets_customer_scope_key
  UNIQUE (organization_id,customer_id,id);
ALTER TABLE field_service_jobs ADD CONSTRAINT field_service_jobs_asset_scope_key
  UNIQUE (organization_id,asset_id,id);

ALTER TABLE customer_quotes ADD COLUMN service_asset_id uuid, ADD COLUMN service_job_id uuid,
  ADD CONSTRAINT customer_quotes_service_job_key UNIQUE (organization_id,service_job_id),
  ADD CONSTRAINT customer_quotes_service_asset_scope FOREIGN KEY (organization_id,customer_id,service_asset_id)
    REFERENCES engineering_assets(organization_id,customer_id,id),
  ADD CONSTRAINT customer_quotes_service_job_scope FOREIGN KEY (organization_id,service_asset_id,service_job_id)
    REFERENCES field_service_jobs(organization_id,asset_id,id),
  ADD CHECK ((service_asset_id IS NULL) = (service_job_id IS NULL)),
  ADD CHECK (service_job_id IS NULL OR status='accepted');
