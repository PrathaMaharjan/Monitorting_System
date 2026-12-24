CREATE TABLE domain_expiry_overrides (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  domain_name text NOT NULL,
  expires_at timestamptz NOT NULL,
  registrar text,
  PRIMARY KEY (organization_id, domain_name)
);
