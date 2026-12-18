ALTER TABLE asset_downtime_events
  ADD COLUMN create_request_sha256 text CHECK (create_request_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN close_request_sha256 text CHECK (close_request_sha256 ~ '^[0-9a-f]{64}$'),
  ADD CHECK (close_request_sha256 IS NULL OR (source='manual' AND ended_at IS NOT NULL));

CREATE FUNCTION protect_equipment_downtime_receipt()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.create_request_sha256 IS DISTINCT FROM OLD.create_request_sha256 OR
     (OLD.ended_at IS NOT NULL AND NEW.close_request_sha256 IS DISTINCT FROM OLD.close_request_sha256) THEN
    RAISE EXCEPTION 'The equipment downtime receipt is immutable' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER equipment_downtime_receipt_immutable BEFORE UPDATE ON asset_downtime_events
  FOR EACH ROW EXECUTE FUNCTION protect_equipment_downtime_receipt();
