// Enterprise API keys — what an enterprise's own agents present to Kaizora's
// MCP endpoint. Only a SHA-256 of the key is stored; the key itself is shown
// once, when it is made.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

import { createHash, randomBytes } from "node:crypto";

export const API_KEY_PREFIX = "kz_live_";

export const API_KEY_SCOPES = {
  "library:read": "Search the library, read assets, audit reports and import status",
  "library:write": "Start imports and re-run analysis",
  "decision:run": "Run Decision Layer scoring on library assets",
  "listings:write": "List library assets on the marketplace",
  "campaigns:read": "Read the account's campaigns: briefs, status, deliveries and how the posts did",
  "remix:read": "Read Remix Studio projects, job status, versions, results and the credit balance",
  "remix:write":
    "Create Remix Studio projects, add references, plan remixes and revisions, and start paid remix jobs (each needs an explicit confirm of the estimated credits)",
} as const;

export type ApiKeyScope = keyof typeof API_KEY_SCOPES;

export const DEFAULT_API_KEY_SCOPES: ApiKeyScope[] = ["library:read", "decision:run"];

/**
 * What every signed-in account's keys may do: Remix Studio over MCP and the CLI (Charles 2026-11-26: "For
 * the other platforms even regular users have access to MCP or CLI"). The library, Decision Layer and
 * listing scopes stay with Agency and Enterprise accounts.
 */
export const OPEN_API_KEY_SCOPES: readonly ApiKeyScope[] = ["remix:read", "remix:write"];

/** The scopes this account may put on a key, in API_KEY_SCOPES order. */
export function scopesFor(agency: boolean): ApiKeyScope[] {
  return (Object.keys(API_KEY_SCOPES) as ApiKeyScope[]).filter((scope) => agency || OPEN_API_KEY_SCOPES.includes(scope));
}

/** What a new key gets when no scopes are sent. */
export function defaultScopesFor(agency: boolean): ApiKeyScope[] {
  return agency ? DEFAULT_API_KEY_SCOPES : ["remix:read"];
}

/**
 * What a stored key may do now: everything it was made with on an agency account, otherwise only the open
 * scopes (a key made while the account had agency access keeps its Remix Studio tools if access ends).
 */
export function effectiveScopes(stored: readonly string[] | null | undefined, agency: boolean): Set<string> {
  const allowed = new Set<string>(scopesFor(agency));
  return new Set((stored ?? []).filter((scope) => allowed.has(scope)));
}

export function isApiKeyScope(value: string): value is ApiKeyScope {
  return Object.prototype.hasOwnProperty.call(API_KEY_SCOPES, value);
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key.trim()).digest("hex");
}

export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const key = `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  return {
    key,
    // Enough to tell keys apart in the settings list.
    prefix: key.slice(0, API_KEY_PREFIX.length + 6),
    hash: hashApiKey(key),
  };
}

export function looksLikeApiKey(value: string | null | undefined): value is string {
  return Boolean(value && value.startsWith(API_KEY_PREFIX) && value.length > API_KEY_PREFIX.length + 20);
}

/** "Bearer kz_live_…" or a bare key from an x-api-key header. */
export function apiKeyFromHeaders(headers: Headers): string | null {
  const authorization = headers.get("authorization") ?? "";
  const bearer = authorization.replace(/^Bearer\s+/i, "").trim();
  if (looksLikeApiKey(bearer)) return bearer;
  const direct = headers.get("x-api-key")?.trim();
  if (looksLikeApiKey(direct)) return direct;
  return null;
}
