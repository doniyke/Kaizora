// The Enterprise overview's security summary, worked out from what is stored (Charles 2026-11-27:
// "Security should be right at the top"). Only facts the account can check on its own pages.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export interface KeyRow {
  client_names: string[] | null;
  last_used_at: string | null;
}

export interface LinkRow {
  password_hash?: string | null;
  has_password?: boolean;
  expires_at: string | null;
  allow_download: boolean;
}

export interface SecuritySummary {
  api_keys: { live: number; client_limited: number; never_used: number; last_used_at: string | null };
  links: { live: number; with_password: number; with_expiry: number; downloads: number };
}

/** Keys passed in are the live (unrevoked) ones; links passed in are unrevoked, and expired ones are left out here. */
export function summarizeSecurity(keys: readonly KeyRow[], links: readonly LinkRow[], now = Date.now()): SecuritySummary {
  const used = keys.map((k) => k.last_used_at).filter((v): v is string => Boolean(v)).sort();
  const live = links.filter((l) => !l.expires_at || Date.parse(l.expires_at) > now);
  return {
    api_keys: {
      live: keys.length,
      client_limited: keys.filter((k) => Array.isArray(k.client_names) && k.client_names.length > 0).length,
      never_used: keys.filter((k) => !k.last_used_at).length,
      last_used_at: used.at(-1) ?? null,
    },
    links: {
      live: live.length,
      with_password: live.filter((l) => l.has_password ?? Boolean(l.password_hash)).length,
      with_expiry: live.filter((l) => Boolean(l.expires_at)).length,
      downloads: live.filter((l) => l.allow_download).length,
    },
  };
}

export const MODEL_PROVIDER_LABELS: Record<string, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic",
  azure_openai: "Azure OpenAI",
  openai_compatible: "Your own endpoint",
};
