"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { EndpointMonitor } from "@/lib/endpoint-monitors";
import { formatNepalTime } from "@/lib/nepal-time";

type Props = { items: EndpointMonitor[]; websites: { id: string; name: string }[]; canEdit: boolean };

export default function EndpointManager({ items, websites, canEdit }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState<EndpointMonitor | null>(null);
  const [archiving, setArchiving] = useState<EndpointMonitor | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function send(method: "POST" | "PUT" | "DELETE", body: Record<string, unknown>) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/endpoint-monitors", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        setError(result?.error ?? "Could not update the monitor.");
        return false;
      }
      setMessage(method === "DELETE" ? "API monitor archived." : "API monitor saved.");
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
    const csv = (key: string) => String(data.get(key) ?? "").split(",").map((value) => value.trim()).filter(Boolean);
    if (await send(editing ? "PUT" : "POST", {
      id: editing?.id, websiteId: data.get("websiteId"), name: data.get("name"), path: data.get("path"),
      interval: Number(data.get("interval")), timeout: Number(data.get("timeout")),
      expected: csv("expected").map(Number), contentType: data.get("contentType"),
      requiredFields: csv("requiredFields"), enabled: data.has("enabled"),
    })) {
      form.reset();
      setEditing(null);
    }
  }

  return <>
    <div className="page-heading"><div><h1>API monitors</h1><p>Check public GET endpoints on your registered websites.</p></div></div>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    <section className="panel table-scroll" aria-label="API monitors">
      {items.length ? <table>
        <thead><tr><th>Monitor</th><th>Website</th><th>Path</th><th>Interval</th><th>Latest status</th><th>Last check (Nepal time)</th>{canEdit && <th>Actions</th>}</tr></thead>
        <tbody>{items.map((item) => {
          const status = item.needs_review ? "Website changed" :
            !item.is_enabled || !item.website_active ? "Paused" : item.last_status ?? "Awaiting check";
          return <tr key={item.id}>
            <td><Link className="font-semibold underline" href={`/monitors/${item.id}`}>{item.name}</Link></td><td>{item.website_name}</td>
            <td className="max-w-64 truncate" title={item.config.path}>{item.config.path}</td><td>{item.interval_seconds} s</td>
            <td><span className={`status-pill ${["success", "failure", "timeout"].includes(status) ? status : "waiting"}`}>{status}</span>
              {item.needs_review && <div className="mt-1 text-xs">Review and save the monitor to resume.</div>}
              {item.error_message && item.last_status === status && <div className="mt-1 text-xs">{item.error_message}</div>}</td>
            <td>{item.last_checked_at ? formatNepalTime(item.last_checked_at) : "—"}</td>
            {canEdit && <td className="space-x-3"><button type="button" className="underline" disabled={pending}
              onClick={() => { setEditing(item); setArchiving(null); setError(""); document.getElementById("api-editor")?.scrollIntoView(); }}>Edit</button>
              <button type="button" className="underline text-red-700" disabled={pending}
                onClick={() => { setArchiving(item); setError(""); }}>Archive</button></td>}
          </tr>;
        })}</tbody>
      </table> : <div className="empty"><strong>No API monitors yet</strong><span>{canEdit ? "Add an endpoint below." : "Your team’s API monitors will appear here."}</span></div>}
    </section>
    {archiving && <section className="panel team-form" aria-label="Confirm archive">
      <h2>Archive {archiving.name}?</h2>
      <p className="text-sm">This stops checks for this API endpoint and keeps its saved results. Website uptime and other monitors continue as usual.</p>
      <div className="flex flex-wrap gap-4">
        <button type="button" className="primary-button" disabled={pending} onClick={async () => {
          if (await send("DELETE", { id: archiving.id })) {
            if (editing?.id === archiving.id) setEditing(null);
            setArchiving(null);
          }
        }}>Confirm archive</button>
        <button type="button" className="underline" disabled={pending} onClick={() => setArchiving(null)}>Cancel</button>
      </div>
    </section>}
    {canEdit && <form id="api-editor" key={editing?.id ?? "create"} className="panel team-form" onSubmit={save}>
      <h2>{editing ? "Edit API monitor" : "Add API monitor"}</h2>
      {!websites.length && <p>Add a <Link className="underline" href="/websites">website</Link> first.</p>}
      <fieldset disabled={pending || !websites.length} className="grid gap-3">
        <label>Name<input name="name" defaultValue={editing?.name} placeholder="Health endpoint" maxLength={200} required /></label>
        <label>Website<select name="websiteId" defaultValue={editing?.website_id ?? ""} required>
          <option value="" disabled>Select a website</option>
          {websites.map((website) => <option value={website.id} key={website.id}>{website.name}</option>)}
        </select></label>
        <label>Endpoint path<input name="path" defaultValue={editing?.config.path} placeholder="/api/health" maxLength={1024} required /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>Check interval (seconds)<input name="interval" type="number" min={30} max={3600} defaultValue={editing?.interval_seconds ?? 60} required /></label>
          <label>Request timeout (ms)<input name="timeout" type="number" min={1000} max={15000} defaultValue={editing?.timeout_ms ?? 5000} required /></label>
        </div>
        <label>Expected HTTP codes<input name="expected" defaultValue={editing?.config.expected.join(", ")} placeholder="Any 2xx response" /></label>
        <label>Expected content type<input name="contentType" defaultValue={editing?.config.contentType} placeholder="application/json" /></label>
        <label>Required JSON fields<input name="requiredFields" defaultValue={editing?.config.requiredFields.join(", ")} placeholder="status, data.version" /></label>
        <p className="text-sm text-slate-600">Separate HTTP codes and JSON fields with commas. Leave optional expectations blank to skip them. Use public paths without secrets.</p>
        <label className="flex items-center gap-2"><input style={{ width: "auto" }} type="checkbox" name="enabled" defaultChecked={editing?.is_enabled ?? true} /> Enabled</label>
        <div className="flex flex-wrap items-center gap-4">
          <button className="primary-button" disabled={pending || !websites.length}>{pending ? "Saving…" : editing ? "Save changes" : "Add API monitor"}</button>
          {editing && <button type="button" className="underline" onClick={() => setEditing(null)}>Cancel edit</button>}
        </div>
      </fieldset>
    </form>}
  </>;
}
