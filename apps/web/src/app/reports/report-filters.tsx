"use client";

import { useState } from "react";
import { nepalDate } from "@/lib/nepal-time";
import type { ReportOptions } from "@/lib/report-options";

export default function ReportFilters({ options, websites }: {
  options: ReportOptions; websites: { id: string; name: string; archived: boolean }[];
}) {
  const [window, setWindow] = useState(options.window);
  return <form method="get" action="/reports" className="panel team-form">
    <input type="hidden" name="kind" value={options.kind} />
    <div className="grid gap-3 sm:grid-cols-3">
      <label>Period<select name="window" value={window} onChange={(event) => setWindow(event.target.value as ReportOptions["window"])}>
        <option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option>
        <option value="30d">Last 30 days</option><option value="custom">Custom dates</option>
      </select></label>
      <label>Website<select name="website" defaultValue={options.website ?? ""}><option value="">All websites</option>
        {websites.map((website) => <option value={website.id} key={website.id}>{website.name}{website.archived ? " (archived)" : ""}</option>)}
      </select></label>
      {options.kind !== "incidents" && <label>Group by<select name="group" defaultValue={options.group}>
        <option value="website">Website uptime monitor</option><option value="monitor">Individual monitor</option>
      </select></label>}
      {options.kind === "incidents" && <input type="hidden" name="group" value={options.group} />}
    </div>
    {window === "custom" && <div className="grid gap-3 sm:grid-cols-2">
      <label>From (Nepal time)<input type="date" name="from" required defaultValue={options.from || nepalDate(options.start)} /></label>
      <label>Through (Nepal time)<input type="date" name="to" required defaultValue={options.to || nepalDate(options.end)} /></label>
    </div>}
    <button className="primary-button">Apply filters</button>
  </form>;
}
