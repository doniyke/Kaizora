// Team seats and roles for the Enterprise workspace (build order step 2). Pure, so the rules are
// tested directly; lib/enterprise/workspace.ts applies them to requests.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export const ROLES = ["admin", "producer", "reviewer", "viewer"] as const;
export type Role = (typeof ROLES)[number];
/** The account holder is the owner: every permission, always. */
export type WorkspaceRole = Role | "owner";

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Owner",
  admin: "Admin",
  producer: "Producer",
  reviewer: "Reviewer",
  viewer: "Viewer",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  admin: "Everything, including the team, API keys, security and settings.",
  producer: "Imports, organizes and shares files, works in the Remix Studio and Campaigns, sends work for approval.",
  reviewer: "Sees everything and approves or asks for changes. Can't change files.",
  viewer: "Sees the workspace. Can't change anything.",
};

/**
 * view: read anything in the workspace.
 * edit: change files, clients, projects and campaigns; share with clients.
 * approve: decide on approval steps.
 * manage: the team, API keys, storage connections, the AI model, settings and security.
 */
export type Permission = "view" | "edit" | "approve" | "manage";

const GRANTS: Record<WorkspaceRole, readonly Permission[]> = {
  owner: ["view", "edit", "approve", "manage"],
  admin: ["view", "edit", "approve", "manage"],
  producer: ["view", "edit"],
  reviewer: ["view", "approve"],
  viewer: ["view"],
};

export function can(role: WorkspaceRole, permission: Permission): boolean {
  return GRANTS[role]?.includes(permission) ?? false;
}

/** What a request needs when a route doesn't say: reading for GET and HEAD, changing for the rest. */
export function permissionForMethod(method: string): Permission {
  return method === "GET" || method === "HEAD" ? "view" : "edit";
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** The Remix Studio and Campaigns, worked in for a workspace: owner, admins and producers of every client. */
export function canCreateInWorkspace(role: WorkspaceRole, clientLimited: boolean): boolean {
  return !clientLimited && can(role, "edit");
}

/**
 * How much of Campaigns a request needs: "create" changes things; "read" opens campaigns (every role,
 * so reviewers and viewers can follow the work they approve or watch); "comment" posts in a campaign's
 * thread (everyone but viewers). Members limited to some clients stay out, as for creating.
 */
/** review: approve a campaign piece or ask for changes (a reviewer's job, as well as an editor's). */
export type WorkspaceAccess = "create" | "read" | "comment" | "review";

export function canUseWorkspace(role: WorkspaceRole, clientLimited: boolean, access: WorkspaceAccess): boolean {
  if (clientLimited) return false;
  if (access === "read") return can(role, "view");
  if (access === "comment" || access === "review") return can(role, "edit") || can(role, "approve");
  return can(role, "edit");
}

/**
 * Enterprise API routes a member limited to some clients may use (with their answers narrowed to those
 * clients). Everything else covers the whole account and is refused, like account-wide tools for a
 * client-limited API key.
 */
export const CLIENT_LIMITED_PATHS = [
  "/api/agency/me",
  "/api/agency/clients",
  "/api/agency/library",
  "/api/agency/approvals",
  "/api/agency/learn",
] as const;

export function clientLimitedMayUse(pathname: string): boolean {
  return CLIENT_LIMITED_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

// ── Invites ─────────────────────────────────────────────────────────────────

export const MAX_INVITES_AT_ONCE = 20;
export const INVITE_DAYS = 14;
const EMAIL = /^[^\s@<>()[\],;:"]+@[a-z0-9.-]+\.[a-z]{2,}$/;

export function cleanEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1);
}

/** Webmail domains no single company owns: never claimable for company sign-in. */
export const PUBLIC_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "gmx.net",
  "mail.com",
  "yandex.com",
  "zoho.com",
]);

export function cleanDomain(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const domain = value.trim().toLowerCase().replace(/^@/, "").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain) && domain.length <= 253 ? domain : null;
}

export type InviteRequest =
  | { ok: true; emails: string[]; role: Role; clients: string[] | null }
  | { ok: false; error: string };

/**
 * { emails | email, role, clients? }. Every address must be valid and, when the workspace limits invites
 * to its own domains, on one of them; a client limit names existing clients only.
 */
export function cleanInvite(
  input: unknown,
  options: { inviteDomains: readonly string[]; existingClients: readonly string[] },
): InviteRequest {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const raw = Array.isArray(body.emails) ? body.emails : typeof body.email === "string" ? body.email.split(/[\s,;]+/) : [];
  const emails: string[] = [];
  for (const value of raw) {
    if (typeof value === "string" && !value.trim()) continue;
    const email = cleanEmail(value);
    if (!email) return { ok: false, error: `Not an email address: ${String(value).slice(0, 60)}` };
    if (!emails.includes(email)) emails.push(email);
  }
  if (emails.length === 0) return { ok: false, error: "Add at least one email address." };
  if (emails.length > MAX_INVITES_AT_ONCE) return { ok: false, error: `Invite up to ${MAX_INVITES_AT_ONCE} people at a time.` };
  if (options.inviteDomains.length) {
    const outside = emails.filter((e) => !options.inviteDomains.includes(emailDomain(e)));
    if (outside.length) return { ok: false, error: `Invites are limited to ${options.inviteDomains.join(", ")}. Not allowed: ${outside.slice(0, 3).join(", ")}.` };
  }
  if (!isRole(body.role)) return { ok: false, error: "Choose a role: admin, producer, reviewer or viewer." };
  const clients = cleanClientList(body.clients, options.existingClients);
  if (!clients.ok) return clients;
  return { ok: true, emails, role: body.role, clients: clients.clients };
}

export function cleanClientList(
  raw: unknown,
  existing: readonly string[],
): { ok: true; clients: string[] | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, clients: null };
  if (!Array.isArray(raw)) return { ok: false, error: "Clients must be a list of names." };
  const names = Array.from(new Set(raw.map((c) => (typeof c === "string" ? c.replace(/\s+/g, " ").trim() : "")).filter(Boolean)));
  if (names.length === 0) return { ok: true, clients: null };
  if (names.length > 20) return { ok: false, error: "Limit someone to at most 20 clients." };
  const unknown = names.filter((n) => !existing.includes(n));
  if (unknown.length) return { ok: false, error: `Not one of your clients: ${unknown.slice(0, 3).join(", ")}.` };
  return { ok: true, clients: names };
}

/** Seats taken: active members and open invites (the owner's own seat isn't counted). */
export function seatsUsed(members: ReadonlyArray<{ status: string }>): number {
  return members.filter((m) => m.status === "active" || m.status === "invited").length;
}

// ── What the session says about how someone signed in ───────────────────────

export interface SessionClaims {
  /** "aal1" (one factor) or "aal2" (two-step sign-in verified this session). */
  aal: string | null;
  /** Sign-in methods this session used: "password", "otp", "oauth", "totp", "sso/saml"… */
  methods: string[];
}

/**
 * The assurance level and methods from a Supabase access token. Only read AFTER the token was verified
 * (auth.getUser): this decodes, it doesn't check the signature.
 */
export function sessionClaims(token: string | null | undefined): SessionClaims {
  const empty: SessionClaims = { aal: null, methods: [] };
  if (!token) return empty;
  const part = token.split(".")[1];
  if (!part) return empty;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const text =
      typeof Buffer !== "undefined"
        ? Buffer.from(b64, "base64").toString("utf8")
        : new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const json = JSON.parse(text) as {
      aal?: unknown;
      amr?: unknown;
    };
    const methods = Array.isArray(json.amr)
      ? json.amr
          .map((entry) => (typeof entry === "string" ? entry : entry && typeof entry === "object" ? (entry as { method?: unknown }).method : null))
          .filter((m): m is string => typeof m === "string")
      : [];
    return { aal: typeof json.aal === "string" ? json.aal : null, methods };
  } catch {
    return empty;
  }
}

export type PolicyFailure = "MFA_REQUIRED" | "SSO_REQUIRED";

/**
 * The workspace's sign-in policies for this session. Two-step sign-in applies to everyone, the owner
 * included. SSO applies to members; the owner keeps a way in that doesn't depend on the company's
 * identity provider (break-glass), and turns SSO off if the provider is down.
 */
export function policyFailure(
  policy: { require_mfa: boolean; sso_required: boolean },
  role: WorkspaceRole,
  claims: SessionClaims,
): PolicyFailure | null {
  if (policy.require_mfa && claims.aal !== "aal2") return "MFA_REQUIRED";
  if (policy.sso_required && role !== "owner" && !claims.methods.includes("sso/saml")) return "SSO_REQUIRED";
  return null;
}

export const POLICY_MESSAGES: Record<PolicyFailure, string> = {
  MFA_REQUIRED: "This workspace requires two-step sign-in. Verify with your authenticator app to continue.",
  SSO_REQUIRED: "This workspace requires your company sign-in (SSO). Sign out, then sign in with SSO.",
};
