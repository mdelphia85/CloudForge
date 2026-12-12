ALTER TABLE sop_revisions ADD UNIQUE (organization_id, asset_id, id);

ALTER TABLE maintenance_plans
  ADD COLUMN source_sop_revision_id uuid,
  ADD FOREIGN KEY (organization_id, asset_id, source_sop_revision_id)
    REFERENCES sop_revisions(organization_id, asset_id, id);
