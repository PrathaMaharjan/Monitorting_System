ALTER TABLE websites
  ADD COLUMN http_interval_seconds integer NOT NULL DEFAULT 60 CHECK (http_interval_seconds BETWEEN 30 AND 3600),
  ADD COLUMN http_timeout_ms integer NOT NULL DEFAULT 5000 CHECK (http_timeout_ms BETWEEN 1000 AND 15000),
  ADD COLUMN http_expected_status smallint[] NOT NULL DEFAULT '{}' CHECK (
    cardinality(http_expected_status) <= 20
    AND array_position(http_expected_status, NULL) IS NULL
    AND (cardinality(http_expected_status) = 0 OR (100 <= ALL(http_expected_status) AND 599 >= ALL(http_expected_status)))
  );

ALTER TABLE monitors ADD COLUMN is_website_uptime boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX monitors_one_website_uptime_idx ON monitors (website_id) WHERE is_website_uptime;

ALTER TABLE check_results ADD COLUMN scheduled_job_id text;
CREATE UNIQUE INDEX check_results_scheduled_job_idx ON check_results (monitor_id, scheduled_job_id) WHERE scheduled_job_id IS NOT NULL;
