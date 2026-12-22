"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { catalog, environments, parents, providers, type CatalogKind, type CatalogRecord } from "@/lib/catalog";

type Props = {
  kind: CatalogKind;
  items: CatalogRecord[];
  options: { id: string; name: string }[];
  page: number;
  hasMore: boolean;
  canEdit: boolean;
};

export default function CatalogManager({ kind, items, options, page, hasMore, canEdit }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState<CatalogRecord | null>(null);
  const [removing, setRemoving] = useState<CatalogRecord | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const { label, singular, description } = catalog[kind];
  const parent = parents[kind];
  const parentLabel = parent ? catalog[parent].singular : "";
  const blocked = Boolean(parent) && options.length === 0;
  const removalVerb = kind === "websites" ? "Archive" : "Delete";

  async function send(method: "POST" | "PUT" | "DELETE", id?: string, body?: Record<string, unknown>) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/${kind}${id ? "/" + id : ""}`, {
        method, headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        setError(result?.error ?? "The change could not be saved.");
        return false;
      }
      setMessage(method === "DELETE" ? (kind === "websites" ? "Website archived." : "Record deleted.") : "Record saved.");
      router.refresh();
      return true;
    } catch {
      setError("Could not connect. Try again.");
      return false;
    } finally {
      setPending(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const body: Record<string, unknown> = Object.fromEntries(data);
    if (kind === "websites") {
      body.is_active = data.has("is_active");
      body.http_interval_seconds = Number(data.get("http_interval_seconds"));
      body.http_timeout_ms = Number(data.get("http_timeout_ms"));
      const codes = String(data.get("http_expected_status") ?? "").trim();
      body.http_expected_status = codes ? codes.split(",").map((code) => Number(code.trim())) : [];
    }
    if (await send(editing ? "PUT" : "POST", editing?.id, body)) {
      form.reset();
      setEditing(null);
    }
  }

  return <>
    <div className="page-heading"><div><h1>{label}</h1><p>{description}</p></div></div>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    <section className="panel table-scroll" aria-label={label}>
      {items.length ? <table>
        <thead><tr><th>Name</th>{parent && <th className="capitalize">{parentLabel}</th>}
          {kind === "clients" && <th>Contact</th>}
          {kind === "websites" && <><th>URL</th><th>Environment</th><th>Status</th></>}
          {canEdit && <th>Actions</th>}</tr></thead>
        <tbody>{items.map((item) => <tr key={item.id}>
          <td><strong>{kind === "websites" ? <Link className="underline" href={`/reports?website=${item.id}`}>{item.name}</Link> : item.name}</strong>{item.description && <p className="max-w-72 whitespace-normal break-words text-xs text-slate-600">{item.description}</p>}</td>
          {parent && <td>{item.parent_name}</td>}
          {kind === "clients" && <td>{[item.contact_email, item.contact_phone].filter(Boolean).join(" · ") || "—"}</td>}
          {kind === "websites" && <><td className="max-w-72 truncate" title={item.base_url}>{item.base_url}</td>
            <td>{item.environment}</td><td><span className={`status-pill ${item.is_active ? "success" : ""}`}>{item.is_active ? "Active" : "Inactive"}</span></td></>}
          {canEdit && <td className="space-x-3">
            <button type="button" className="underline" disabled={pending} onClick={() => {
              setEditing(item); setRemoving(null); setError("");
              document.getElementById("catalog-editor")?.scrollIntoView();
            }}>Edit</button>
            <button type="button" className="underline text-red-700" disabled={pending} onClick={() => { setRemoving(item); setError(""); }}>{removalVerb}</button>
          </td>}
        </tr>)}</tbody>
      </table> : <div className="empty"><strong>No {kind} on this page</strong><span>{canEdit ? "Add a record using the form below." : "Records will appear here when added."}</span></div>}
    </section>
    {(page > 1 || hasMore) && <nav aria-label="Pagination" className="flex items-center gap-3">
      {page > 1 && <Link className="time-chip" href={`/${kind}?page=${page - 1}`}>Previous</Link>}
      <span className="text-sm">Page {page}</span>
      {hasMore && <Link className="time-chip" href={`/${kind}?page=${page + 1}`}>Next</Link>}
    </nav>}
    {removing && <section className="panel team-form" aria-label={`Confirm ${removalVerb.toLowerCase()}`}>
      <h2>{removalVerb} {removing.name}?</h2>
      <p className="text-sm">{kind === "websites"
        ? "This stops monitoring and removes the website from Websites and Overview. Previous check results are kept."
        : "This permanently removes the record. Records with dependencies cannot be deleted."}</p>
      <div className="flex items-center gap-4">
        <button type="button" className="primary-button" disabled={pending} onClick={async () => {
          if (await send("DELETE", removing.id)) {
            if (editing?.id === removing.id) setEditing(null);
            setRemoving(null);
          }
        }}>Confirm {removalVerb.toLowerCase()}</button>
        <button type="button" className="underline" disabled={pending} onClick={() => setRemoving(null)}>Cancel</button>
      </div>
    </section>}
    {canEdit && <form id="catalog-editor" key={editing?.id ?? "create"} className="panel team-form" onSubmit={save}>
      <h2>{editing ? "Edit" : "Add"} {singular}</h2>
      {blocked && parent && <p className="text-sm">Add a <Link className="underline" href={`/${parent}`}>{parentLabel}</Link> first.</p>}
      <fieldset disabled={pending || blocked} className="grid gap-3">
        <label>Name<input name="name" defaultValue={editing?.name} required maxLength={200} /></label>
        {parent && <label><span className="capitalize">{parentLabel}</span><select name="parent_id" required defaultValue={editing?.parent_id ?? ""}>
          <option value="" disabled>Select a {parentLabel}</option>
          {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select></label>}
        <label>Description<input name="description" defaultValue={editing?.description ?? ""} maxLength={2000} /></label>
        {kind === "clients" && <div className="grid gap-3 sm:grid-cols-2">
          <label>Contact email<input name="contact_email" type="email" defaultValue={editing?.contact_email ?? ""} maxLength={320} /></label>
          <label>Contact phone<input name="contact_phone" type="tel" defaultValue={editing?.contact_phone ?? ""} maxLength={60} /></label>
        </div>}
        {kind === "websites" && <>
          <label>Website URL<input name="base_url" type="url" placeholder="https://example.com" defaultValue={editing?.base_url} required maxLength={2048} /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Hosting provider<select name="hosting_provider" defaultValue={editing?.hosting_provider ?? "other"}>
              {editing?.hosting_provider && !providers.some((provider) => provider === editing.hosting_provider) &&
                <option value={editing.hosting_provider} disabled>{editing.hosting_provider} (choose a provider)</option>}
              {providers.map((provider) => <option key={provider}>{provider}</option>)}</select></label>
            <label>Environment<select name="environment" defaultValue={editing?.environment ?? "production"}>
              {environments.map((environment) => <option key={environment}>{environment}</option>)}</select></label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Check interval (seconds)<input name="http_interval_seconds" type="number" min={30} max={3600} defaultValue={editing?.http_interval_seconds ?? 60} required /></label>
            <label>Request timeout (ms)<input name="http_timeout_ms" type="number" min={1000} max={15000} defaultValue={editing?.http_timeout_ms ?? 5000} required /></label>
          </div>
          <label>Expected HTTP codes<input name="http_expected_status" placeholder="Any 2xx response" pattern="[ ]*[0-9]{3}([ ]*,[ ]*[0-9]{3})*[ ]*"
            title="Enter comma-separated HTTP codes, or leave blank to accept any 2xx response."
            defaultValue={editing?.http_expected_status?.join(", ")} /></label>
          <p className="text-sm text-slate-600">The worker checks public HTTP and HTTPS URLs on standard ports.</p>
          <label className="flex items-center gap-2"><input style={{ width: "auto" }} name="is_active" type="checkbox" defaultChecked={editing?.is_active ?? true} /> Active</label>
        </>}
        <div className="flex flex-wrap items-center gap-4">
          <button className="primary-button" disabled={pending || blocked}>{pending ? "Saving…" : editing ? "Save changes" : `Add ${singular}`}</button>
          {editing && <button type="button" className="underline" onClick={() => setEditing(null)}>Cancel edit</button>}
        </div>
      </fieldset>
    </form>}
  </>;
}
