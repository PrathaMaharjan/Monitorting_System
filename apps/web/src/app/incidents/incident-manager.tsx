"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Incident, IncidentFilters, IncidentFiltersOptions } from "@/lib/incidents";

const statusOptions = [["all", "All"], ["active", "Active"], ["open", "Open"], ["acknowledged", "Acknowledged"], ["resolved", "Resolved"]];
const eventLabels: Record<string, string> = {
  opened: "Opened", recovered: "Recovered", acknowledge: "Acknowledged", resolve: "Resolved", note: "Note",
  monitor_archived: "Monitor archived",
};
const time = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const utc = (value: string) => time.format(new Date(value)) + " UTC";

function duration(start: string, end: string) {
  const mins = Math.max(0, Math.floor((Date.parse(end) - Date.parse(start)) / 60000));
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : mins ? `${mins}m` : "<1m";
}

export default function IncidentManager({ items, page, hasMore, filters, options, canEdit }: {
  items: Incident[]; page: number; hasMore: boolean; filters: IncidentFilters; options: IncidentFiltersOptions; canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  function filterLink(overrides: { status?: string; page?: string }) {
    const entries = Object.entries({ ...filters, ...overrides }).filter(([, value]) => value);
    return `/incidents?${new URLSearchParams(entries)}`;
  }
  async function action(id: string, action: string, note?: string) {
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await fetch("/api/incidents", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action, note }),
      });
      if (!result.ok) { setError((await result.json().catch(() => null))?.error ?? "The change could not be saved."); return false; }
      setMessage("Incident updated."); router.refresh(); return true;
    } catch { setError("Could not connect. Try again."); return false; }
    finally { setBusy(false); }
  }

  return <>
    <nav className="flex flex-wrap gap-2" aria-label="Incident status">
      {statusOptions.map(([id, label]) => <Link className="time-chip" aria-current={filters.status === id ? "page" : undefined}
        href={filterLink({ status: id })} key={id}>{label}</Link>)}
    </nav>
    <form method="get" action="/incidents" className="panel team-form sm:grid-cols-4" key={filterLink({})}>
      <input type="hidden" name="status" value={filters.status} />
      <label>Severity<select name="severity" defaultValue={filters.severity}><option value="">All severities</option><option value="critical">Critical</option><option value="warning">Warning</option><option value="info">Info</option></select></label>
      <label>Website<select name="website" defaultValue={filters.website}><option value="">All websites</option>{options.websites.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}</select></label>
      <label>Client<select name="client" defaultValue={filters.client}><option value="">All clients</option>{options.clients.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}</select></label>
      <button className="primary-button self-end">Apply filters</button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {!items.length && <section className="panel empty"><strong>No incidents in this view</strong><span>Incidents open after three consecutive failed checks.</span></section>}
    {items.map((item) => <details key={item.id} className="panel p-4" data-incident={item.id}>
      <summary className="cursor-pointer"><strong>{item.title}</strong> <span className={`status-pill ${item.status === "resolved" ? "success" : "failure"}`}>{item.status}</span>
        <span className="ml-2 text-sm capitalize">{item.severity}</span>
        <span className="ml-3 text-sm text-slate-600">{item.website} · {utc(item.started_at)} · {item.resolved_at ? duration(item.started_at, item.resolved_at) : "Ongoing"}</span></summary>
      <div className="mt-4 grid gap-4">
        <p className="text-sm text-slate-600">{item.client} / {item.project} / {item.website} · {item.monitor}</p>
        {item.resolved_at && <p className="text-sm">Resolved {utc(item.resolved_at)}</p>}
        {item.latest_error && <p className="text-sm">Last failure: {item.latest_error}</p>}
        {canEdit && item.status !== "resolved" && <div className="flex flex-wrap gap-3">
          {item.status === "open" && <button type="button" className="primary-button" disabled={busy} onClick={() => void action(item.id, "acknowledge")}>Acknowledge</button>}
          <button type="button" className="time-chip" disabled={busy} onClick={() => void action(item.id, "resolve")}>Resolve manually</button>
        </div>}
        <div><h3 className="font-semibold">Timeline</h3>
          <ul className="mt-2 grid gap-2 text-sm">{item.events.map((event) => <li key={event.id} className="border-l pl-3">
            <strong>{eventLabels[event.event_type] ?? event.event_type}</strong> · {utc(event.created_at)}
            <p className="whitespace-pre-wrap break-words">{event.message}</p>
          </li>)}</ul></div>
        {item.checks.length > 0 && <div><h3 className="font-semibold">Related checks</h3>
          <ul className="mt-2 grid gap-1 text-sm">{item.checks.map((check) => <li key={check.id}>{utc(check.checked_at)} · {check.status}{check.http_status ? ` · HTTP ${check.http_status}` : ""}{check.error_message ? ` · ${check.error_message}` : ""}</li>)}</ul>
        </div>}
        {canEdit && <form className="team-form !p-0" onSubmit={async (event) => {
          event.preventDefault(); const form = event.currentTarget; const values = new FormData(form);
          if (await action(item.id, "note", String(values.get("note")))) form.reset();
        }}>
          <label>Investigation note<input name="note" maxLength={2000} required /></label>
          <button className="primary-button" disabled={busy}>Add note</button>
        </form>}
      </div>
    </details>)}
    {(page > 1 || hasMore) && <nav className="flex items-center gap-3" aria-label="Pagination">
      {page > 1 && <Link className="time-chip" href={filterLink({ page: String(page - 1) })}>Previous</Link>}
      <span className="text-sm">Page {page}</span>
      {hasMore && <Link className="time-chip" href={filterLink({ page: String(page + 1) })}>Next</Link>}
    </nav>}
  </>;
}
