"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Channel, DeliveryRow } from "@/lib/notification-db";
import { formatNepalTime } from "@/lib/nepal-time";

const levels: Record<string, string> = { all: "All severities", warning: "Warning and critical", critical: "Critical only" };
const alertLabels: Record<string, string> = { opened: "Downtime", recovered: "Recovery", ssl_expiry: "SSL expiry", domain_expiry: "Domain expiry" };

export default function NotificationManager({ channels, deliveries }: { channels: Channel[]; deliveries: DeliveryRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Channel | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await fetch("/api/notifications", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editing?.id, recipient: data.get("recipient"), downtime: data.has("downtime"),
          recovery: data.has("recovery"), sslExpiry: data.has("sslExpiry"), domainExpiry: data.has("domainExpiry"),
          enabled: data.has("enabled"), minimumSeverity: data.get("minimumSeverity"),
        }),
      });
      if (!result.ok) { setError((await result.json().catch(() => null))?.error ?? "Could not save the recipient."); return; }
      form.reset(); setEditing(null); setMessage("Alert recipient saved."); router.refresh();
    } catch {
      setError("Could not connect. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="page-heading"><div><h1>Email alerts</h1><p>Choose who receives downtime, recovery, and expiration alerts.</p></div></div>
    {error && <p role="alert" className="form-error">{error}</p>}
    {message && <p role="status">{message}</p>}
    <section aria-label="Alert recipients" className="panel table-scroll">
      <div className="panel-heading"><div><h2>Recipients</h2><p>Delivery requires SMTP settings on the worker.</p></div></div>
      {channels.length === 0 ? <div className="empty"><strong>No recipients yet</strong></div> : <table>
        <thead><tr><th>Email</th><th>Downtime</th><th>Recovery</th><th>SSL expiry</th><th>Domain expiry</th><th>Incident severity</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{channels.map((channel) => <tr key={channel.id}>
          <td><strong>{channel.recipient}</strong></td><td>{channel.downtime ? "On" : "Off"}</td><td>{channel.recovery ? "On" : "Off"}</td>
          <td>{channel.ssl_expiry ? "On" : "Off"}</td>
          <td>{channel.domain_expiry ? "On" : "Off"}</td>
          <td>{levels[channel.minimum_severity]}</td>
          <td>{channel.is_enabled ? "Enabled" : "Disabled"}</td>
          <td><button type="button" className="underline" disabled={busy}
            onClick={() => { setEditing(channel); setError(""); document.getElementById("alert-editor")?.scrollIntoView(); }}>Edit</button></td>
        </tr>)}</tbody>
      </table>}
    </section>
    <form id="alert-editor" key={editing?.id ?? "create"} className="panel team-form" onSubmit={save}>
      <h2>{editing ? "Edit recipient" : "Add recipient"}</h2>
      <fieldset disabled={busy} className="grid gap-3">
        <label>Email address<input name="recipient" type="email" defaultValue={editing?.recipient} maxLength={254} required /></label>
        <label>Incident severity<select name="minimumSeverity" defaultValue={editing?.minimum_severity ?? "all"}>
          {Object.entries(levels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select></label>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2"><input style={{ width: "auto" }} name="downtime" type="checkbox" defaultChecked={editing?.downtime ?? true} /> Downtime</label>
          <label className="flex items-center gap-2"><input style={{ width: "auto" }} name="recovery" type="checkbox" defaultChecked={editing?.recovery ?? true} /> Recovery</label>
          <label className="flex items-center gap-2"><input style={{ width: "auto" }} name="sslExpiry" type="checkbox" defaultChecked={editing?.ssl_expiry ?? false} /> SSL expiry</label>
          <label className="flex items-center gap-2"><input style={{ width: "auto" }} name="domainExpiry" type="checkbox" defaultChecked={editing?.domain_expiry ?? false} /> Domain expiry</label>
          <label className="flex items-center gap-2"><input style={{ width: "auto" }} name="enabled" type="checkbox" defaultChecked={editing?.is_enabled ?? true} /> Enabled</label>
        </div>
        <div className="flex items-center flex-wrap gap-4">
          <button className="primary-button" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Add recipient"}</button>
          {editing && <button type="button" className="underline" onClick={() => setEditing(null)}>Cancel edit</button>}
        </div>
      </fieldset>
    </form>
    <section aria-label="Delivery history" className="panel table-scroll">
      <div className="panel-heading"><div><h2>Delivery history</h2><p>Latest 50 alerts. Accepted means the SMTP server accepted the message for sending.</p></div></div>
      {!deliveries.length ? <div className="empty"><strong>No email alerts yet</strong></div> : <table>
        <thead><tr><th>Recipient</th><th>Alert</th><th>Details</th><th>Status</th><th>Queued (Nepal time)</th></tr></thead>
        <tbody>{deliveries.map((delivery) => <tr key={delivery.id}>
          <td>{delivery.recipient ?? "—"}</td><td>{alertLabels[delivery.event_type ?? ""] ?? "—"}</td>
          <td>{delivery.title}</td><td>
            <span className={`status-pill ${delivery.status === "sent" ? "success" : delivery.status === "failed" ? "failure" : "waiting"}`}>
              {delivery.status === "sent" ? "Accepted" : delivery.status}
            </span>
            {delivery.error_message && <p className="mt-1 text-xs text-slate-600">{delivery.error_message}</p>}
          </td><td>{formatNepalTime(delivery.created_at)}</td>
        </tr>)}</tbody>
      </table>}
    </section>
  </>;
}
