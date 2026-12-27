CREATE TABLE cloudwatch_snapshots (
  website_id uuid PRIMARY KEY REFERENCES websites(id),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  aws_region text NOT NULL,
  instance_id text NOT NULL,
  points jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(points) = 'array' AND jsonb_array_length(points) <= 12),
  last_attempt_at timestamptz NOT NULL,
  last_synced_at timestamptz,
  error_message text
);

CREATE INDEX cloudwatch_snapshots_organization_idx ON cloudwatch_snapshots (organization_id);
