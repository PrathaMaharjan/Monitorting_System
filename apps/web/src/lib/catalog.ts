export const catalog = {
  clients: { label: "Clients", singular: "client", description: "Manage the customers whose websites you monitor." },
  projects: { label: "Projects", singular: "project", description: "Group related websites under a client." },
  websites: { label: "Websites", singular: "website", description: "Register websites and manage their deployment details." },
} as const;

export type CatalogKind = keyof typeof catalog;
export const parents = { clients: null, projects: "clients", websites: "projects" } as const;
export const editors = ["administrator", "manager"] as const;
export const readers = [...editors, "developer", "viewer"] as const;
export const environments = ["production", "staging", "development"] as const;
export const providers = ["Vercel", "Hostinger", "AWS", "VPS", "Netlify", "other"] as const;
export const pageSize = 25;
export const isKind = (kind: string): kind is CatalogKind => Object.hasOwn(catalog, kind);
export const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
export const validPage = (page: number) => Number.isSafeInteger(page) && page >= 1 && page <= 100000;

export type CatalogRecord = {
  id: string;
  name: string;
  description: string | null;
  parent_id?: string;
  parent_name?: string;
  contact_email?: string | null;
  contact_phone?: string | null;
  base_url?: string;
  hosting_provider?: string;
  environment?: string;
  is_active?: boolean;
  http_interval_seconds?: number;
  http_timeout_ms?: number;
  http_expected_status?: number[];
};
