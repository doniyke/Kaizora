// The Enterprise activity log: what each action is called, how a row reads, and the CSV export.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

/** Groups the activity page filters by. Every action starts with one of these and a dot. */
export const ACTIVITY_GROUPS: Record<string, string> = {
  access: "Sign-ins and access",
  team: "Team",
  security: "Security",
  keys: "API keys",
  settings: "Settings",
  clients: "Clients",
  library: "Library",
  links: "Client links",
  approvals: "Approvals",
  studio: "Remix Studio",
  campaigns: "Campaigns",
  decision: "Decision Layer",
  reports: "Reports",
};

const ACTIONS: Record<string, string> = {
  "access.opened": "Opened the workspace",
  "access.joined": "Joined the workspace",
  "team.invited": "Invited someone",
  "team.invite_resent": "Sent an invite again",
  "team.role_changed": "Changed someone's role",
  "team.removed": "Removed someone",
  "team.invite_cancelled": "Cancelled an invite",
  "security.policy_changed": "Changed a sign-in policy",
  "security.sso_requested": "Asked for company sign-in (SSO)",
  "security.sso_changed": "Changed company sign-in (SSO)",
  "keys.created": "Created an API key",
  "keys.revoked": "Revoked an API key",
  "settings.changed": "Changed settings",
  "settings.model_changed": "Changed the AI model",
  "settings.storage_connected": "Connected storage",
  "settings.storage_disconnected": "Disconnected storage",
  "clients.created": "Added a client",
  "clients.updated": "Changed a client's brand kit",
  "clients.renamed": "Renamed a client",
  "clients.merged": "Merged a client into another",
  "clients.removed": "Removed a client",
  "clients.filed": "Filed work under a client",
  "clients.unfiled": "Took work out of a client",
  "library.imported": "Started an import",
  "library.bulk": "Changed files in bulk",
  "library.changed": "Changed a file",
  "library.deleted": "Deleted a file",
  "links.created": "Created a client link",
  "links.revoked": "Revoked a client link",
  "links.feedback": "A client left feedback",
  "approvals.requested": "Sent work for approval",
  "approvals.approved": "Approved a step",
  "approvals.changes_requested": "Asked for changes",
  "approvals.resubmitted": "Sent changes back for approval",
  "approvals.cancelled": "Cancelled an approval",
  "approvals.completed": "Work was approved",
  "studio.request": "Worked in the Remix Studio",
  "campaigns.request": "Worked in Campaigns",
  "decision.run": "Ran the Decision Layer",
  "reports.exported": "Exported a report",
};

export function actionLabel(action: string): string {
  return ACTIONS[action] ?? action.replace(/[._]/g, " ");
}

export function actionGroup(action: string): string {
  const group = action.split(".")[0];
  return ACTIVITY_GROUPS[group] ?? "Other";
}

export function isActivityGroup(value: unknown): value is string {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(ACTIVITY_GROUPS, value);
}

export interface ActivityRow {
  id: number | string;
  actor_label: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  client_name: string | null;
  detail: Record<string, unknown> | null;
  created_at: string;
}

/** One line for a row: the action, then what it was about ("Invited someone: ana@studio.com as Producer"). */
export function describeActivity(row: Pick<ActivityRow, "action" | "detail">): string {
  const detail = row.detail ?? {};
  const about = typeof detail.summary === "string" ? detail.summary : null;
  return about ? `${actionLabel(row.action)}: ${about}` : actionLabel(row.action);
}

/**
 * A spreadsheet cell that is only ever text: quoted, quotes doubled, and a leading = + - @ (or tab/CR)
 * neutralized so a value someone typed (a client name, a file title) can't run as a formula.
 */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function activityCsv(rows: readonly ActivityRow[]): string {
  const header = ["When (UTC)", "Who", "What", "Client", "Target", "Details"];
  const lines = rows.map((row) =>
    [
      row.created_at,
      row.actor_label,
      describeActivity(row),
      row.client_name ?? "",
      row.target_type ? `${row.target_type}${row.target_id ? ` ${row.target_id}` : ""}` : "",
      row.detail ?? {},
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.map(csvCell).join(","), ...lines].join("\r\n");
}

/** A short label for a Studio or Campaigns request made for a workspace ("POST /api/remix/projects/…/jobs"). */
export function requestLabel(method: string, pathname: string): string {
  const path = pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id");
  const known: Array<[RegExp, string]> = [
    [/^POST \/api\/remix\/projects$/, "Started a Studio project"],
    [/^POST \/api\/remix\/projects\/:id\/jobs$/, "Started a generation"],
    [/^POST \/api\/remix\/projects\/:id\/agent/, "Worked with the Studio agent"],
    [/^POST \/api\/remix\/projects\/:id\/references/, "Added an element"],
    [/^POST \/api\/remix\/projects\/:id\/versions\/:id\/save$/, "Saved a result"],
    [/^POST \/api\/remix\/projects\/:id\/versions\/:id\/(dub|captions|upscale|stills|variants|sfx|stems|voice-clean)$/, "Used a Studio tool"],
    [/^DELETE \/api\/remix/, "Deleted something in the Studio"],
    [/^POST \/api\/campaigns$/, "Created a campaign"],
    [/^POST \/api\/campaigns\/:id\/payment$/, "Paid for a campaign"],
    [/^POST \/api\/campaigns\/:id\/review$/, "Reviewed a campaign delivery"],
    [/^POST \/api\/campaigns\/:id\/actions$/, "Acted on a campaign"],
  ];
  const key = `${method} ${path}`;
  return known.find(([pattern]) => pattern.test(key))?.[1] ?? `${method} ${path}`;
}
