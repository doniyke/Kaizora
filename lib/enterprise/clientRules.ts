// The enterprise workspace's rules (build order step 1, Charles 2026-11-27): one place per client
// or brand holding its library files, Remix Studio projects, Campaigns, Decision Layer runs and
// client links.
//
// A client is a campaign_brands row. Everything filed under it points at it by name, exactly like
// library_assets.client_name and the client limit on API keys (clientScopeRules.ts), so a name is
// matched exactly and a rename goes through enterprise_rename_client (all tables in one go).
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export const MAX_CLIENT_NAME = 80;
export const MAX_COLORS = 8;
export const MAX_FONTS = 4;
export const MAX_FONT_NAME = 60;
export const MAX_GUIDELINES = 3000;
/** A logo as uploaded; it is re-encoded to a PNG of at most LOGO_SIZE px. */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
export const LOGO_SIZE = 512;

/** A client or campaign name as typed: trimmed, single-spaced, capped; empty means none (as the library does). */
export function cleanClientName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_CLIENT_NAME) || null;
}

/** "#ABC", "abc", "#aabbcc" → "#aabbcc"; anything else → null. */
export function cleanColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const hex = value.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${hex.split("").map((c) => c + c).join("")}`;
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`;
  return null;
}

// Letters (any script), digits, spaces and the few marks font names use: "Neue Haas Grotesk", "Söhne", "IBM Plex Sans".
const FONT_NAME = /^[\p{L}\p{N} .'&+-]+$/u;

export interface BrandKit {
  colors: string[];
  fonts: string[];
  guidelines: string | null;
}

export type BrandKitResult = { ok: true; kit: Partial<BrandKit> } | { ok: false; error: string };

/**
 * The brand-kit fields present in a request, cleaned. A field that isn't sent is left out (unchanged);
 * an empty list or text clears it. A bad color or font is refused rather than dropped, so what the
 * person typed is what is kept.
 */
export function cleanBrandKit(input: unknown): BrandKitResult {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const kit: Partial<BrandKit> = {};

  if (body.colors !== undefined) {
    if (!Array.isArray(body.colors)) return { ok: false, error: "Colors must be a list of hex codes like #1a2b3c." };
    const colors: string[] = [];
    for (const raw of body.colors) {
      const color = cleanColor(raw);
      if (!color) return { ok: false, error: `Not a hex color: ${String(raw).slice(0, 20)}. Use a code like #1a2b3c.` };
      if (!colors.includes(color)) colors.push(color);
    }
    if (colors.length > MAX_COLORS) return { ok: false, error: `A brand kit holds up to ${MAX_COLORS} colors.` };
    kit.colors = colors;
  }

  if (body.fonts !== undefined) {
    if (!Array.isArray(body.fonts)) return { ok: false, error: "Fonts must be a list of font names." };
    const fonts: string[] = [];
    for (const raw of body.fonts) {
      const font = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
      if (!font) continue;
      if (font.length > MAX_FONT_NAME || !FONT_NAME.test(font)) {
        return { ok: false, error: `Not a font name: ${font.slice(0, 30)}.` };
      }
      if (!fonts.some((f) => f.toLowerCase() === font.toLowerCase())) fonts.push(font);
    }
    if (fonts.length > MAX_FONTS) return { ok: false, error: `A brand kit holds up to ${MAX_FONTS} fonts.` };
    kit.fonts = fonts;
  }

  if (body.guidelines !== undefined) {
    if (body.guidelines !== null && typeof body.guidelines !== "string") return { ok: false, error: "Guidelines must be text." };
    const guidelines = typeof body.guidelines === "string" ? body.guidelines.replace(/\r\n/g, "\n").trim() : "";
    if (guidelines.length > MAX_GUIDELINES) return { ok: false, error: `Guidelines can be up to ${MAX_GUIDELINES.toLocaleString("en-US")} characters.` };
    kit.guidelines = guidelines || null;
  }

  return { ok: true, kit };
}

export type LogoType = "png" | "jpeg" | "webp";

/**
 * What a logo file really is, from its first bytes (never its name or the browser's type). SVG and
 * everything else is refused: an SVG can carry script, and the logo is shown inside the app.
 */
export function sniffLogo(bytes: Uint8Array): LogoType | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  return null;
}

// ── Filing work under a client ──────────────────────────────────────────────

/** What can be filed under a client from its workspace (files also from the library's select mode). */
export const ASSIGN_KINDS = ["files", "projects", "decisions", "links"] as const;
export type AssignKind = (typeof ASSIGN_KINDS)[number];

export const ASSIGN_LIMIT: Record<AssignKind, number> = { files: 500, projects: 100, decisions: 100, links: 100 };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAssignKind(value: unknown): value is AssignKind {
  return typeof value === "string" && (ASSIGN_KINDS as readonly string[]).includes(value);
}

export type AssignRequest =
  | { ok: true; kind: AssignKind; ids: string[]; campaign?: string | null }
  | { ok: false; error: string };

/**
 * { kind, ids, campaign? }. Ids must all be UUIDs (one bad id refuses the request, so nothing is
 * filed half-way); `campaign` only applies to files and projects, and is left unchanged when absent.
 */
export function cleanAssign(input: unknown): AssignRequest {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (!isAssignKind(body.kind)) return { ok: false, error: "Choose what to file: files, projects, decisions or links." };
  if (!Array.isArray(body.ids) || body.ids.length === 0) return { ok: false, error: "Choose at least one item." };
  const ids = Array.from(new Set(body.ids));
  if (ids.some((id) => typeof id !== "string" || !UUID.test(id))) return { ok: false, error: "One of the items isn't valid." };
  if (ids.length > ASSIGN_LIMIT[body.kind]) return { ok: false, error: `File at most ${ASSIGN_LIMIT[body.kind]} at a time.` };
  const out: AssignRequest = { ok: true, kind: body.kind, ids: ids as string[] };
  if (body.campaign !== undefined && (body.kind === "files" || body.kind === "projects")) {
    out.campaign = cleanClientName(body.campaign);
  }
  return out;
}

/** Why a client can't be removed, from the codes enterprise_remove_client raises; null for any other error. */
export function removalRefusal(message: string | null | undefined): string | null {
  if (!message) return null;
  if (message.includes("KEYS_LIMITED")) {
    return "API keys are limited to this client. Revoke them, or limit them to other clients, before removing it. Otherwise a key could lose its limit.";
  }
  if (message.includes("HAS_CAMPAIGNS")) {
    return "This client has campaigns. Merge it into another client instead (rename it to that client's name), so its campaigns keep their brand.";
  }
  return null;
}

// ── The brand, for the agents ───────────────────────────────────────────────

export interface BrandForAgent {
  name: string;
  website?: string | null;
  industry?: string | null;
  description?: string | null;
  audience?: string | null;
  voice?: string | null;
  colors?: readonly string[] | null;
  fonts?: readonly string[] | null;
  guidelines?: string | null;
}

/**
 * The Remix Studio agent's brand section for a project filed under a client: the brand profile the
 * account keeps, so what the agent plans and writes stays on brand (the build order's "brand kit that
 * the Studio … check[s] work against").
 */
export function brandBrief(brand: BrandForAgent): string {
  const lines = [
    `# Brand: ${brand.name}`,
    `This project is for the client "${brand.name}". Keep what you plan and write on brand. The profile below is the account's own record of the brand.`,
    brand.industry ? `- Industry: ${brand.industry}` : null,
    brand.website ? `- Website: ${brand.website}` : null,
    brand.description ? `- About: ${brand.description}` : null,
    brand.audience ? `- Audience: ${brand.audience}` : null,
    brand.voice ? `- Voice: ${brand.voice}` : null,
    brand.colors?.length ? `- Brand colors: ${brand.colors.join(", ")} (the first is the main color). Use them for on-screen text, graphics and set dressing where it fits.` : null,
    brand.fonts?.length ? `- Brand fonts: ${brand.fonts.join(", ")}. Captions and on-screen text should match them in style.` : null,
    brand.guidelines ? `- Guidelines:\n${brand.guidelines.split("\n").map((l) => `  ${l}`).join("\n")}` : null,
    "If a request goes against these guidelines, say so in one line and offer an on-brand way to do it.",
  ];
  return lines.filter((l): l is string => l !== null).join("\n");
}

// ── The workspace's campaign list ───────────────────────────────────────────

export interface WorkspaceCampaign {
  name: string;
  files: number;
  projects: number;
  campaigns: number;
}

/**
 * Every campaign of a client, from the three places a campaign name lives: the library's files, the
 * Studio projects and the Campaigns run for this brand. Names match exactly, like the library filter.
 */
export function workspaceCampaigns(
  library: ReadonlyArray<{ campaign: string | null; files: number }>,
  projects: ReadonlyArray<{ campaign_name: string | null }>,
  campaigns: ReadonlyArray<{ name: string }>,
): WorkspaceCampaign[] {
  const byName = new Map<string, WorkspaceCampaign>();
  const entry = (name: string) => {
    let row = byName.get(name);
    if (!row) {
      row = { name, files: 0, projects: 0, campaigns: 0 };
      byName.set(name, row);
    }
    return row;
  };
  for (const row of library) if (row.campaign) entry(row.campaign).files += row.files;
  for (const row of projects) if (row.campaign_name) entry(row.campaign_name).projects += 1;
  for (const row of campaigns) if (row.name) entry(row.name).campaigns += 1;
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

export interface ClientListRow {
  name: string;
  last_activity: string | null;
  created_at: string;
}

/** Most recently worked on first; never-used clients by name after them. */
export function sortClients<T extends ClientListRow>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const at = a.last_activity ? Date.parse(a.last_activity) : 0;
    const bt = b.last_activity ? Date.parse(b.last_activity) : 0;
    if (at !== bt) return bt - at;
    return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  });
}

/** Black or white text on a brand color swatch, whichever reads (WCAG relative luminance). */
export function textOn(hex: string): "#000000" | "#ffffff" {
  const color = cleanColor(hex);
  if (!color) return "#ffffff";
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.179 ? "#000000" : "#ffffff";
}
