// Pure helpers for the kaizora CLI (no network, no file writes), so they are
// tested directly. The CLI talks only to Kaizora's MCP endpoint: every rule
// (scopes, rights, estimates, confirms, rate limits) is enforced server-side.

import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

/** Exit codes scripts can rely on. */
export const EXIT = {
  ok: 0,
  error: 1, // unexpected failure
  usage: 2, // bad command or arguments
  auth: 3, // no key, invalid or revoked key
  refused: 4, // Kaizora refused the request (scope, rights, conflicts, credits, not found)
  declined: 5, // the user said no at the confirmation prompt
  unavailable: 6, // network error, timeout or rate limit: safe to retry later
};

/** Where the key file lives: %APPDATA%\kaizora on Windows, ~/.config/kaizora elsewhere. */
export function configPath(env = process.env, platform = process.platform) {
  if (env.KAIZORA_CONFIG) return env.KAIZORA_CONFIG;
  if (platform === "win32") return join(env.APPDATA || join(homedir(), "AppData", "Roaming"), "kaizora", "config.json");
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "kaizora", "config.json");
}

const KEY_FORMAT = /^kz_live_[A-Za-z0-9_-]{16,200}$/;
export const isApiKey = (key) => typeof key === "string" && KEY_FORMAT.test(key.trim());

/** Only the prefix and last 4 characters, never the key. */
export const maskKey = (key) => (isApiKey(key) ? `kz_live_…${key.trim().slice(-4)}` : "(none)");

/** The site to talk to: an https URL, or http only for this computer (development). */
export function normalizeBaseUrl(raw) {
  let url;
  try {
    url = new URL(String(raw ?? "").trim());
  } catch {
    return null;
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  return url.origin;
}

/** The site when none is given (--url, KAIZORA_URL or the saved file pick another, such as staging). */
export const DEFAULT_SITE = "https://kaizora.ai";

/** Key and site from the environment first, then the config file, then kaizora.ai. */
export function resolveCredentials(env, fileConfig) {
  const key = env.KAIZORA_API_KEY?.trim() || fileConfig?.api_key || null;
  const url = normalizeBaseUrl(env.KAIZORA_URL || fileConfig?.url || DEFAULT_SITE);
  return { key: isApiKey(key) ? key.trim() : null, url, keySource: env.KAIZORA_API_KEY ? "KAIZORA_API_KEY" : fileConfig?.api_key ? "config file" : null };
}

/**
 * argv → { positionals, flags }. Flags: --name value, --name=value, or bare
 * booleans listed in `booleans`. Unknown flags are kept for the command to reject.
 */
export function parseArgs(argv, booleans = []) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = arg.slice(2, eq > 0 ? eq : undefined);
    if (eq > 0) flags[name] = arg.slice(eq + 1);
    else if (booleans.includes(name)) flags[name] = true;
    else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) flags[name] = argv[++i];
    else flags[name] = true;
  }
  return { positionals, flags };
}

/** Flags a command doesn't accept (typos must not be silently ignored). */
export const unknownFlags = (flags, allowed) => Object.keys(flags).filter((f) => !allowed.includes(f));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v) => typeof v === "string" && UUID.test(v);

/** File extension → upload content type (the same list the server accepts). */
export const UPLOAD_TYPES = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
};
export function uploadTypeFor(fileName) {
  const ext = String(fileName).toLowerCase().split(".").pop();
  return UPLOAD_TYPES[ext] ?? null;
}

/** JSON with sorted keys, so the same plan always gives the same text. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Idempotency key from what is being run (project, version, plan content):
 * re-running the same submit returns the job already started instead of
 * charging again. `nonce` (from --new-run) deliberately starts another run.
 */
export function idempotencyKeyFor(parts, nonce = "") {
  const digest = createHash("sha256").update(canonicalJson(parts)).update(String(nonce)).digest("hex");
  return `cli-${digest.slice(0, 40)}`;
}

/** Exit code for an HTTP status from the MCP endpoint. */
export function exitForHttp(status) {
  if (status === 401 || status === 403) return EXIT.auth;
  if (status === 429 || status >= 500) return EXIT.unavailable;
  return EXIT.error;
}

/** Exit code for a tool error message (isError) from the server. */
export function exitForToolError(message) {
  const m = String(message);
  if (/Too many requests/i.test(m)) return EXIT.unavailable;
  if (/does not have the ".*" scope/i.test(m)) return EXIT.auth;
  return EXIT.refused;
}

/** "y" / "yes" only; anything else (including just Enter) is no. */
export const isYes = (answer) => /^(y|yes)$/i.test(String(answer ?? "").trim());

export function confirmQuestion(estimate) {
  const credits = estimate.estimated_max_credits;
  return `Reserve up to ${credits} credit${credits === 1 ? "" : "s"}? Unused retry credits and failed jobs are refunded. [y/N] `;
}

/** Human summary of an estimate (warnings and limitations included, nothing hidden). */
export function formatEstimate(e) {
  const lines = [`Plan ${e.plan_id}${e.workflow ? ` (${e.workflow})` : ""}`, `Up to ${e.estimated_max_credits} credits, including automatic retries.`];
  for (const w of e.warnings ?? []) lines.push(`  ! ${w}`);
  for (const l of e.limitations ?? []) lines.push(`  - ${l}`);
  return lines.join("\n");
}

export function formatConflicts(conflicts) {
  return (conflicts ?? []).map((c) => `  ${c.severity === "blocking" ? "✗" : "!"} ${c.message}`).join("\n");
}

/** Status line without links; the signed output URL is shown only on request. */
export function formatJob(j) {
  const credits = j.charged_credits ? `, charged ${j.charged_credits}` : j.reserved_credits ? `, reserved ${j.reserved_credits}` : "";
  return `${j.id}  ${j.status}${j.status_detail ? ` — ${j.status_detail}` : ""}${credits}${j.version_id ? `\nversion ${j.version_id}` : ""}\n${j.next_action ?? ""}`.trim();
}

export function formatResult(r, showUrl) {
  const checks = Object.entries(r.validation ?? {})
    .map(([k, v]) => `  ${k.replace(/_/g, " ")}: ${v?.score ?? v?.verdict ?? "?"}${v?.verdict === "weak" ? " (weak)" : ""}`)
    .join("\n");
  return [
    `${r.id}  ${r.media_type}${r.label ? `  "${r.label}"` : ""}`,
    checks ? `AI checks (0–100, judged by AI, not measured):\n${checks}` : "",
    ...(r.limitations ?? []).map((l) => `  - ${l}`),
    showUrl ? `Download (expires): ${r.output_url}` : "Use --download <file> to save it, or --show-url to print the private link.",
  ]
    .filter(Boolean)
    .join("\n");
}
