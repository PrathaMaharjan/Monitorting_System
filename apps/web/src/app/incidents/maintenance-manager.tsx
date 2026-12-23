"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { MaintenanceWindow } from "@/lib/incidents";
import { formatNepalTime, parseNepalDateTime } from "@/lib/nepal-time";

export default function MaintenanceManager({ websites, windows, canEdit }: {
  websites: { id: string; name: string }[]; windows: MaintenanceWindow[]; canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function send(method: "POST" | "DELETE", body: Record<string, string>) {
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await fetch("/api/maintenance", {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!result.ok) { setError((await result.json().catch(() => null))?.error ?? "The change could not be saved."); return false; }
      setMessage(method === "POST" ? "Maintenance scheduled." : "Maintenance window updated."); router.refresh(); return true;
    } catch { setError("Could not connect. Try again."); return false; }
    finally { setBusy(false); }
  }

  async function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
    const starts = parseNepalDateTime(String(data.get("starts")));
    const ends = parseNepalDateTime(String(data.get("ends")));
    if (!Number.isFinite(starts) || !Number.isFinite(ends) || starts >= ends) {
      setError("Choose an end time after the start time."); return;
    }
    if (await send("POST", { website: String(data.get("website")), description: String(data.get("description")),
      starts: new Date(starts).toISOString(), ends: new Date(ends).toISOString() })) form.reset();
  }

  return <>
    {error && <p className="form-error" role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    <section aria-label="Maintenance windows" className="panel table-scroll">
      {!windows.length ? <div className="empty"><strong>No maintenance windows</strong></div> : <table>
        <thead><tr><th>Website</th><th>Start (Nepal time)</th><th>End (Nepal time)</th><th>Status</th>{canEdit && <th>Actions</th>}</tr></thead>
        <tbody>{windows.map((item) => <tr key={item.id}>
          <td><strong>{item.website}</strong>{item.description && <p className="text-xs text-slate-600">{item.description}</p>}</td>
          <td>{formatNepalTime(item.starts_at)}</td><td>{formatNepalTime(item.ends_at)}</td><td>{item.state}</td>
          {canEdit && <td>{item.state !== "Ended" && <button className="underline" type="button" disabled={busy}
            onClick={() => void send("DELETE", { id: item.id })}>{item.state === "Scheduled" ? "Cancel" : "End now"}</button>}</td>}
        </tr>)}</tbody></table>}
    </section>
    {canEdit && <form onSubmit={schedule} className="panel team-form">
      <h2>Schedule maintenance</h2>
      {!websites.length && <p>Add a <Link className="underline" href="/websites">website</Link> first.</p>}
      <fieldset disabled={busy || !websites.length} className="grid gap-3">
        <label>Website<select name="website" defaultValue="" required><option disabled value="">Select a website</option>
          {websites.map((website) => <option key={website.id} value={website.id}>{website.name}</option>)}
        </select></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>Start (Nepal time)<input type="datetime-local" name="starts" required /></label>
          <label>End (Nepal time)<input type="datetime-local" name="ends" required /></label>
        </div>
        <label>Description<input name="description" maxLength={500} /></label>
        <button className="primary-button" disabled={busy || !websites.length}>Schedule maintenance</button>
      </fieldset>
    </form>}
  </>;
}
