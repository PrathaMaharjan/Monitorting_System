CREATE TABLE infrastructure_sources (
  website_id uuid PRIMARY KEY REFERENCES websites(id),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  last_received_at timestamptz NOT NULL
);

CREATE INDEX infrastructure_sources_organization_idx ON infrastructure_sources (organization_id);

CREATE TABLE infrastructure_samples (
  website_id uuid NOT NULL REFERENCES infrastructure_sources(website_id),
  received_at timestamptz NOT NULL,
  cpu_percent double precision NOT NULL CHECK (cpu_percent BETWEEN 0 AND 100),
  memory_used_bytes bigint NOT NULL CHECK (memory_used_bytes >= 0),
  memory_total_bytes bigint NOT NULL CHECK (memory_total_bytes > 0 AND memory_used_bytes <= memory_total_bytes),
  disk_used_bytes bigint NOT NULL CHECK (disk_used_bytes >= 0),
  disk_total_bytes bigint NOT NULL CHECK (disk_total_bytes > 0 AND disk_used_bytes <= disk_total_bytes),
  uptime_seconds bigint NOT NULL CHECK (uptime_seconds >= 0),
  PRIMARY KEY (website_id, received_at)
);
