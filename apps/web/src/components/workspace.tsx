import Link from "next/link";
import { Activity, Bell, Bug, Building2, CalendarClock, ChartNoAxesColumnIncreasing, Cloud, FolderKanban, Globe2, LayoutDashboard, LogOut, Mail, Network, Radio, Server, ShieldCheck, Users } from "lucide-react";
import type { ReactNode } from "react";
import type { UserSession } from "@/lib/auth";

export function Brand() {
  return <span className="brand"><span className="brand-mark"><Activity size={21} /></span> Sitewatch</span>;
}

export function Workspace({ user, organization, section, children }: {
  user: UserSession; organization: string; section: "Overview" | "Monitors" | "Team" | "Clients" | "Projects" | "Websites" | "API monitors" | "SSL certificates" | "Domain expiration" | "Application errors" | "Infrastructure" | "AWS CloudWatch" | "Incidents" | "Reports" | "Email alerts"; children: ReactNode;
}) {
  return <div className="workspace">
    <aside className="sidebar">
      <Link href="/dashboard" className="brand-link"><Brand /></Link>
      <div className="workspace-label"><span className="workspace-avatar">{organization.slice(0, 1).toUpperCase()}</span><div><strong>{organization}</strong><small>Workspace</small></div></div>
      <nav aria-label="Workspace">
        <p className="nav-label">Monitoring</p>
        <Link href="/dashboard" aria-current={section === "Overview" ? "page" : undefined}><LayoutDashboard size={17} /> Overview</Link>
        <Link href="/monitors" aria-current={section === "Monitors" ? "page" : undefined}><Radio size={17} /> Monitors</Link>
        <Link href="/api-monitors" aria-current={section === "API monitors" ? "page" : undefined}><Network size={17} /> API monitors</Link>
        <Link href="/ssl-certificates" aria-current={section === "SSL certificates" ? "page" : undefined}><ShieldCheck size={17} /> SSL certificates</Link>
        <Link href="/domains" aria-current={section === "Domain expiration" ? "page" : undefined}><CalendarClock size={17} /> Domain expiration</Link>
        <Link href="/application-errors" aria-current={section === "Application errors" ? "page" : undefined}><Bug size={17} /> Application errors</Link>
        <Link href="/infrastructure" aria-current={section === "Infrastructure" ? "page" : undefined}><Server size={17} /> Infrastructure</Link>
        <Link href="/cloudwatch" aria-current={section === "AWS CloudWatch" ? "page" : undefined}><Cloud size={17} /> AWS CloudWatch</Link>
        <Link href="/incidents" aria-current={section === "Incidents" ? "page" : undefined}><Bell size={17} /> Incidents</Link>
        <Link href="/reports" aria-current={section === "Reports" ? "page" : undefined}><ChartNoAxesColumnIncreasing size={17} /> Reports</Link>
        <p className="nav-label">Catalog</p>
        <Link href="/clients" aria-current={section === "Clients" ? "page" : undefined}><Building2 size={17} /> Clients</Link>
        <Link href="/projects" aria-current={section === "Projects" ? "page" : undefined}><FolderKanban size={17} /> Projects</Link>
        <Link href="/websites" aria-current={section === "Websites" ? "page" : undefined}><Globe2 size={17} /> Websites</Link>
        {user.role === "administrator" && <><p className="nav-label">Settings</p>
          <Link href="/settings/users" aria-current={section === "Team" ? "page" : undefined}><Users size={17} /> Team</Link>
          <Link href="/settings/notifications" aria-current={section === "Email alerts" ? "page" : undefined}><Mail size={17} /> Email alerts</Link></>}
      </nav>
      <div className="sidebar-account"><span className="workspace-avatar">{user.name.slice(0, 1).toUpperCase()}</span><div><strong>{user.name}</strong><small>{user.role}</small></div>
        <form method="post" action="/api/auth/logout"><button className="icon-button" aria-label="Sign out" title="Sign out"><LogOut size={17} /></button></form>
      </div>
    </aside>
    <div className="workspace-body">
      <header className="topbar"><span>Workspace <span className="breadcrumb-divider">/</span> <strong>{section}</strong></span><span className="topbar-org">{organization}</span></header>
      <main className="content">{children}</main>
    </div>
  </div>;
}
