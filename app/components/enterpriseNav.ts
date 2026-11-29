// The Enterprise workspace's pages, listed under Business › Enterprise in the side panel on /agency pages
// (like the creator Dashboard's). Security comes first after the overview (Charles 2026-11-27: "Security
// should be right at the top"). The server checks every role; the panel only leaves out what a role can't open.

import {
  Activity,
  Building2,
  ClipboardCheck,
  FileBarChart,
  FolderInput,
  GraduationCap,
  Images,
  Link2,
  ScanSearch,
  Settings2,
  ShieldCheck,
  Bot,
  Users,
  LayoutDashboard,
} from "lucide-react";
import type { PanelItem } from "./kaizora/SidePanel";

export function enterpriseItems(role: string | null, clientLimited: boolean): PanelItem[] {
  const admin = role === null || role === "owner" || role === "admin";
  const items: Array<[PanelItem, boolean]> = [
    [{ key: "ent-overview", label: "Overview", icon: LayoutDashboard, href: "/agency" }, !clientLimited],
    [{ key: "ent-security", label: "Security", icon: ShieldCheck, href: "/agency/security" }, !clientLimited],
    [{ key: "ent-clients", label: "Clients", icon: Building2, href: "/agency/clients" }, true],
    [{ key: "ent-library", label: "Library", icon: Images, href: "/agency/library" }, true],
    [{ key: "ent-approvals", label: "Approvals", icon: ClipboardCheck, href: "/agency/approvals" }, true],
    [{ key: "ent-links", label: "Client links", icon: Link2, href: "/agency/collections" }, !clientLimited],
    [{ key: "ent-import", label: "Import", icon: FolderInput, href: "/agency/import" }, !clientLimited],
    [{ key: "ent-agents", label: "Agents", icon: Bot, href: "/agency/agents" }, !clientLimited],
    [{ key: "ent-audit", label: "Audit", icon: ScanSearch, href: "/agency/audit" }, !clientLimited],
    [{ key: "ent-reports", label: "Reports", icon: FileBarChart, href: "/agency/reports" }, !clientLimited],
    [{ key: "ent-team", label: "Team", icon: Users, href: "/agency/team" }, !clientLimited],
    [{ key: "ent-activity", label: "Activity log", icon: Activity, href: "/agency/activity" }, admin && !clientLimited],
    [{ key: "ent-learn", label: "Training", icon: GraduationCap, href: "/agency/learn" }, true],
    [{ key: "ent-settings", label: "Settings", icon: Settings2, href: "/agency/settings" }, admin && !clientLimited],
  ];
  return items.filter(([, show]) => show).map(([item]) => item);
}
