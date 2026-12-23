export type EndpointConfig = {
  kind: "http-endpoint";
  websiteUrl: string;
  path: string;
  expected: number[];
  contentType: string;
  requiredFields: string[];
};

export type EndpointMonitor = {
  id: string;
  website_id: string;
  website_name: string;
  website_active: boolean;
  needs_review: boolean;
  name: string;
  interval_seconds: number;
  timeout_ms: number;
  config: EndpointConfig;
  is_enabled: boolean;
  last_status: string | null;
  last_checked_at: Date | string | null;
  error_message: string | null;
};
