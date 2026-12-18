ALTER TABLE sessions ADD COLUMN organization_id uuid;

UPDATE sessions s
SET organization_id = (
  SELECT m.organization_id FROM organization_members m
  WHERE m.user_id = s.user_id
  ORDER BY m.created_at, m.organization_id LIMIT 1
);

ALTER TABLE sessions ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE sessions ADD CONSTRAINT sessions_membership_fk
  FOREIGN KEY (organization_id, user_id)
  REFERENCES organization_members (organization_id, user_id)
  ON DELETE CASCADE;

CREATE INDEX sessions_organization_id_idx ON sessions (organization_id);
