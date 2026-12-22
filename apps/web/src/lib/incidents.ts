export type Incident = {
  id: string; title: string; status: "open" | "acknowledged" | "resolved"; severity: string;
  website: string; project: string; client: string; monitor: string;
  started_at: string; acknowledged_at: string | null; resolved_at: string | null; latest_error: string | null;
  events: { id: string; event_type: string; message: string; created_at: string }[];
  checks: { id: string; status: string; http_status: number | null; error_message: string | null; checked_at: string }[];
};
export type MaintenanceWindow = {
  id: string; website: string; description: string | null; starts_at: string; ends_at: string;
  state: "Scheduled" | "In progress" | "Ended";
};

export type IncidentFilters = { status: string; severity: string; website: string; client: string };
export type IncidentFiltersOptions = {
  websites: { id: string; name: string }[];
  clients: { id: string; name: string }[];
};
