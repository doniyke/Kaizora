// Client-limited API keys (§23 agents document: "access should also be scoped
// by workspace, client, and permitted action"). A key may be limited to some of
// the agency's clients (library_assets.client_name). Such a key only reaches
// files and Remix projects of those clients, and is refused account-wide tools
// whose answers would show other clients' work. A key without a limit works as
// before. Deny by default: a file or project without a client is outside every
// limit. Pure, so the rules are tested directly.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export const MAX_KEY_CLIENTS = 20;
export const MAX_CLIENT_NAME = 80;

export type ClientScope =
  | { limited: false }
  | { limited: true; clients: readonly string[] };

export const UNLIMITED: ClientScope = { limited: false };

/** The scope stored on a key row (`client_names`): null or empty means no limit. */
export function clientScopeFrom(clientNames: unknown): ClientScope {
  if (!Array.isArray(clientNames)) return UNLIMITED;
  const clients = clientNames.filter((c): c is string => typeof c === "string" && c.trim().length > 0);
  return clients.length ? { limited: true, clients } : UNLIMITED;
}

/** Exact match on the stored name: the agency picks clients from its own list. */
export function allowsClient(scope: ClientScope, clientName: string | null | undefined): boolean {
  if (!scope.limited) return true;
  return typeof clientName === "string" && scope.clients.includes(clientName);
}

export type KeyClientsResult = { ok: true; clients: string[] | null } | { ok: false; error: string };

/**
 * The client limit for a new key. Absent, null or [] means no limit. Every
 * name must be one of this agency's existing clients, so a typo can't make a
 * key that silently reaches nothing (or something else).
 */
export function cleanKeyClients(raw: unknown, existing: readonly string[]): KeyClientsResult {
  if (raw === undefined || raw === null) return { ok: true, clients: null };
  if (!Array.isArray(raw)) return { ok: false, error: "Clients must be a list of names." };
  const names = Array.from(new Set(raw.map((c) => (typeof c === "string" ? c.trim() : ""))));
  if (names.length === 0) return { ok: true, clients: null };
  if (names.some((n) => n.length === 0 || n.length > MAX_CLIENT_NAME)) return { ok: false, error: "Each client name must be 1–80 characters." };
  if (names.length > MAX_KEY_CLIENTS) return { ok: false, error: `A key can be limited to at most ${MAX_KEY_CLIENTS} clients.` };
  const unknown = names.filter((n) => !existing.includes(n));
  if (unknown.length) return { ok: false, error: `Not a client in your library: ${unknown.slice(0, 3).join(", ")}.` };
  return { ok: true, clients: names };
}

/**
 * Library tools whose answers cover the whole account (totals, audit findings,
 * imports, agent feed) or that pull in new files from account-wide storage.
 * A client-limited key is refused them rather than shown a partial picture.
 */
export const ACCOUNT_WIDE_TOOLS = new Set([
  "get_library_overview",
  "get_audit_report",
  "list_imports",
  "get_agent_activity",
  "import_from_storage",
]);

/** Remix tools over the account-wide saved cast (characters and products). */
export const ACCOUNT_WIDE_REMIX_TOOLS = new Set(["list_saved_cast", "save_to_cast", "add_cast_to_project", "add_cast_angles", "delete_saved_cast"]);

export const LIMITED_KEY_REFUSAL =
  "This API key is limited to certain clients, so it can't use tools that cover the whole account. Use a key without a client limit.";

export type SearchClientFilter = { ok: true; client?: string; clients?: readonly string[] } | { ok: false };

/** The client filter a library search runs with. */
export function searchClientFilter(scope: ClientScope, requested: string | null | undefined): SearchClientFilter {
  const wanted = typeof requested === "string" && requested.trim() ? requested.trim() : null;
  if (!scope.limited) return wanted ? { ok: true, client: wanted } : { ok: true };
  if (wanted) return scope.clients.includes(wanted) ? { ok: true, client: wanted } : { ok: false };
  return { ok: true, clients: scope.clients };
}

export type ProjectClientResult = { ok: true; client: string | null } | { ok: false; error: string };

/**
 * The client a new Remix project belongs to. A limited key must name one of
 * its clients (or has exactly one, used by default); an unlimited key may name
 * any client or none.
 */
export function projectClientFor(scope: ClientScope, requested: unknown): ProjectClientResult {
  const wanted = typeof requested === "string" ? requested.trim() : "";
  if (wanted.length > MAX_CLIENT_NAME) return { ok: false, error: "The client name must be at most 80 characters." };
  if (!scope.limited) return { ok: true, client: wanted || null };
  if (!wanted) {
    return scope.clients.length === 1
      ? { ok: true, client: scope.clients[0] }
      : { ok: false, error: `Give client: one of ${scope.clients.join(", ")}.` };
  }
  return scope.clients.includes(wanted) ? { ok: true, client: wanted } : { ok: false, error: "This API key can't create projects for that client." };
}
