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
  "remix:read": "Read Remix Studio projects, job status, versions, results and the credit balance",
  "remix:write":
    "Create Remix Studio projects, add references, plan remixes and revisions, and start paid remix jobs (each needs an explicit confirm of the estimated credits)",
} as const;

export type ApiKeyScope = keyof typeof API_KEY_SCOPES;

export const DEFAULT_API_KEY_SCOPES: ApiKeyScope[] = ["library:read", "decision:run"];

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
