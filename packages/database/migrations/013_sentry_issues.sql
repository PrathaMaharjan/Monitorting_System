CREATE TABLE sentry_issue_snapshots (
  website_id uuid PRIMARY KEY REFERENCES websites(id),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  sentry_region text NOT NULL CHECK (sentry_region IN ('us', 'de')),
  sentry_organization text NOT NULL,
  sentry_project text NOT NULL,
  issues jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(issues) = 'array' AND jsonb_array_length(issues) <= 50),
  last_attempt_at timestamptz NOT NULL,
  last_synced_at timestamptz,
  retry_after timestamptz,
  error_message text
);

CREATE INDEX sentry_issue_snapshots_organization_idx ON sentry_issue_snapshots (organization_id);
