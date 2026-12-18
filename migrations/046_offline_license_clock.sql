CREATE TABLE offline_license_clock (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  observed_through timestamptz NOT NULL CHECK (isfinite(observed_through))
);

ALTER TABLE offline_license_clock ENABLE ROW LEVEL SECURITY;
CREATE POLICY offline_license_clock_read ON offline_license_clock FOR SELECT USING (true);

-- The application requests an observation. PostgreSQL chooses the time.
CREATE FUNCTION cloudforge_observe_offline_license_clock()
RETURNS TABLE(database_now timestamptz, observed_through timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior timestamptz;
BEGIN
  INSERT INTO public.offline_license_clock(singleton,observed_through)
    VALUES (true,clock_timestamp()) ON CONFLICT (singleton) DO NOTHING;
  SELECT checkpoint.observed_through INTO STRICT prior
    FROM public.offline_license_clock AS checkpoint WHERE singleton FOR UPDATE;
  database_now := clock_timestamp();
  observed_through := greatest(prior,database_now);
  IF observed_through > prior THEN
    UPDATE public.offline_license_clock SET observed_through=database_now WHERE singleton;
  END IF;
  RETURN NEXT;
END;
$$;
