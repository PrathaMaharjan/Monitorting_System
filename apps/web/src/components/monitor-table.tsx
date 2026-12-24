import { Radio } from "lucide-react";
import Link from "next/link";
import type { MonitorRow } from "@/lib/monitor-db";
import { domainCheckLabel } from "@/lib/domain-display";
import { formatNepalTime } from "@/lib/nepal-time";

export function MonitorTable({ rows, showInterval = false }: { rows: MonitorRow[]; showInterval?: boolean }) {
  if (!rows.length) {
    return <div className="empty">
      <Radio size={23} />
      <strong>No monitors yet</strong>
      <span>The worker creates an HTTP monitor for each active website.</span>
      <Link className="underline" href="/websites">View websites</Link>
    </div>;
  }

  return <div className="table-scroll">
    <table>
      <thead>
        <tr>
          <th scope="col">Monitor</th>
          <th scope="col">Website</th>
          <th scope="col">Type</th>
          <th scope="col">Status</th>
          {showInterval && <th scope="col">Check interval</th>}
          <th scope="col">HTTP code</th>
          <th scope="col">Response time</th>
          <th scope="col">Last check (Nepal time)</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((monitor) => {
          const domain = monitor.type === "domain";
          const status = !monitor.is_enabled ? "Paused" : domain ? domainCheckLabel(monitor.domain_state, monitor.last_status) :
            monitor.last_status ?? "Awaiting check";
          const tone = !monitor.is_enabled || (domain && monitor.last_status === "success" && monitor.domain_state !== "registered")
            ? "waiting" : monitor.last_status ?? "waiting";
          return <tr key={monitor.id}>
            <td><Link className="font-semibold underline" href={`/monitors/${monitor.id}`}>{monitor.name}</Link></td>
            <td>{monitor.website}</td>
            <td className="uppercase">{monitor.type}</td>
            <td><span className={`status-pill ${tone}`}>{status}</span></td>
            {showInterval && <td>{domain ? "24 hours" : `${monitor.interval_seconds} s`}</td>}
            <td>{monitor.http_status ?? "—"}</td>
            <td>{monitor.response_time_ms === null ? "—" : `${monitor.response_time_ms} ms`}</td>
            <td>{monitor.last_checked_at ? formatNepalTime(monitor.last_checked_at) : "—"}</td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}
