// What the Enterprise sales page shows as proof (Charles 2026-12-04: "There are elements of high profile clients,
// success stories, and key metrics on how the platforms has helped brands and agencies reach success. There should
// be finished campaign videos and examples as well."). Everything shown is real: clients, stories and finished
// campaign videos are entered by KAIZORA's superadmin with the client's OK to show them; every number has a
// source, or is counted live from the platform. Nothing is shown until it's entered. Pure.

export const SHOWCASE_SETTING_KEY = "enterprise_showcase";

export interface ShowcaseClient {
  id: string;
  name: string;
  /** A picture link: an upload (public assets bucket) or https. Without one, the name is shown in type. */
  logo_url: string | null;
  /** The client agreed to be named. Nothing is shown without it. */
  permission: boolean;
}

export interface ShowcaseStory {
  id: string;
  client: string;
  /** "Launched a skincare line in 9 markets in 3 weeks". */
  title: string;
  summary: string;
  /** The headline result, e.g. "3.2×" with "more saves than their studio ads". */
  result_value: string | null;
  result_label: string | null;
  quote: string | null;
  quote_by: string | null;
  video_url: string | null;
  poster_url: string | null;
  permission: boolean;
}

export interface ShowcaseMetric {
  id: string;
  value: string;
  label: string;
  /** Where the number comes from, shown under it ("KAIZORA campaigns, Oct–Nov 2026"). Required. */
  source: string;
}

export interface ShowcaseVideo {
  id: string;
  title: string;
  client: string | null;
  /** "TikTok", "Instagram Reel" … */
  platform: string | null;
  video_url: string;
  poster_url: string | null;
  permission: boolean;
}

/** Numbers counted from the platform itself, shown only when the superadmin turns them on. */
export const LIVE_METRICS = {
  studio_videos: { label: "videos made in the Remix Studio" },
  campaigns_delivered: { label: "campaigns delivered" },
  pieces_approved: { label: "campaign pieces approved" },
  creators_open: { label: "creators open to briefs" },
  days_to_delivery: { label: "days from brief to delivery, on average" },
  agent_moves: { label: "moves made by campaign agents" },
} as const;
export type LiveMetricKey = keyof typeof LIVE_METRICS;
export const LIVE_METRIC_KEYS = Object.keys(LIVE_METRICS) as LiveMetricKey[];
export const LIVE_SOURCE = "Counted live on KAIZORA";

export interface Showcase {
  clients: ShowcaseClient[];
  stories: ShowcaseStory[];
  metrics: ShowcaseMetric[];
  videos: ShowcaseVideo[];
  live_metrics: LiveMetricKey[];
}

export const EMPTY_SHOWCASE: Showcase = { clients: [], stories: [], metrics: [], videos: [], live_metrics: [] };

export const SHOWCASE_LIMITS = { clients: 24, stories: 6, metrics: 6, videos: 12 } as const;

const text = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const t = value.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

/** A link the page may load: an https URL (an upload's public link is one). */
export function mediaUrl(value: unknown): string | null {
  const t = text(value, 2000);
  if (!t) return null;
  try {
    const url = new URL(t);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

const idOf = (value: unknown, index: number, prefix: string) => text(value, 40) ?? `${prefix}${index + 1}`;
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === "object") : [];

export type CleanResult = { ok: true; showcase: Showcase } | { ok: false; error: string };

/** What the superadmin saved, checked: lengths, links, a source for every number. */
export function cleanShowcase(input: unknown): CleanResult {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const clients: ShowcaseClient[] = [];
  for (const [i, c] of list(raw.clients).slice(0, SHOWCASE_LIMITS.clients).entries()) {
    const name = text(c.name, 80);
    if (!name) continue;
    clients.push({ id: idOf(c.id, i, "c"), name, logo_url: mediaUrl(c.logo_url), permission: c.permission === true });
  }
  const stories: ShowcaseStory[] = [];
  for (const [i, s] of list(raw.stories).slice(0, SHOWCASE_LIMITS.stories).entries()) {
    const client = text(s.client, 80);
    const title = text(s.title, 140);
    const summary = text(s.summary, 600);
    if (!client && !title && !summary) continue;
    if (!client || !title || !summary) return { ok: false, error: `Story ${i + 1} needs the client, a title and what happened.` };
    const resultValue = text(s.result_value, 16);
    const resultLabel = text(s.result_label, 80);
    if (Boolean(resultValue) !== Boolean(resultLabel)) return { ok: false, error: `Story ${i + 1}: give the result both a number and what it measures.` };
    stories.push({
      id: idOf(s.id, i, "s"),
      client,
      title,
      summary,
      result_value: resultValue,
      result_label: resultLabel,
      quote: text(s.quote, 400),
      quote_by: text(s.quote_by, 80),
      video_url: mediaUrl(s.video_url),
      poster_url: mediaUrl(s.poster_url),
      permission: s.permission === true,
    });
  }
  const metrics: ShowcaseMetric[] = [];
  for (const [i, m] of list(raw.metrics).slice(0, SHOWCASE_LIMITS.metrics).entries()) {
    const value = text(m.value, 16);
    const label = text(m.label, 80);
    const source = text(m.source, 120);
    if (!value && !label && !source) continue;
    if (!value || !label) return { ok: false, error: `Number ${i + 1} needs the number and what it measures.` };
    if (!source) return { ok: false, error: `Number ${i + 1} needs a source, so anyone can see where it comes from.` };
    metrics.push({ id: idOf(m.id, i, "m"), value, label, source });
  }
  const videos: ShowcaseVideo[] = [];
  for (const [i, v] of list(raw.videos).slice(0, SHOWCASE_LIMITS.videos).entries()) {
    const url = mediaUrl(v.video_url);
    const title = text(v.title, 100);
    if (!url && !title) continue;
    if (!url) return { ok: false, error: `Video ${i + 1} needs a video (upload one or paste an https link).` };
    if (!title) return { ok: false, error: `Video ${i + 1} needs a title.` };
    videos.push({ id: idOf(v.id, i, "v"), title, client: text(v.client, 80), platform: text(v.platform, 40), video_url: url, poster_url: mediaUrl(v.poster_url), permission: v.permission === true });
  }
  const live = Array.isArray(raw.live_metrics)
    ? [...new Set(raw.live_metrics.filter((k): k is LiveMetricKey => typeof k === "string" && k in LIVE_METRICS))]
    : [];
  return { ok: true, showcase: { clients, stories, metrics, videos, live_metrics: live } };
}

/** The saved showcase (a JSON text), or the empty one when nothing is saved or it can't be read. */
export function parseShowcase(value: string | null | undefined): Showcase {
  if (!value) return EMPTY_SHOWCASE;
  try {
    const result = cleanShowcase(JSON.parse(value));
    return result.ok ? result.showcase : EMPTY_SHOWCASE;
  } catch {
    return EMPTY_SHOWCASE;
  }
}

export interface LiveCounts {
  studio_videos: number;
  campaigns_delivered: number;
  pieces_approved: number;
  creators_open: number;
  /** null when no campaign has been delivered yet. */
  days_to_delivery: number | null;
  agent_moves: number;
}

/** A live count as the page shows it: "1,240"; "4.5" days; nothing for a count with nothing to show. */
export function liveValue(key: LiveMetricKey, counts: LiveCounts): string | null {
  const n = counts[key];
  if (n === null || !Number.isFinite(n) || n <= 0) return null;
  return key === "days_to_delivery" ? (Math.round(n * 10) / 10).toLocaleString("en-US") : Math.round(n).toLocaleString("en-US");
}

/** Average days from a campaign's start to its delivery, over the campaigns delivered so far. */
export function averageDays(rows: ReadonlyArray<{ created_at: string; delivered_at: string | null }>): number | null {
  const spans = rows
    .filter((r) => r.delivered_at)
    .map((r) => (Date.parse(r.delivered_at!) - Date.parse(r.created_at)) / 86_400_000)
    .filter((d) => Number.isFinite(d) && d >= 0);
  if (spans.length === 0) return null;
  return spans.reduce((a, b) => a + b, 0) / spans.length;
}

export interface PublicShowcase {
  clients: Array<Omit<ShowcaseClient, "permission">>;
  stories: Array<Omit<ShowcaseStory, "permission">>;
  metrics: ShowcaseMetric[];
  videos: Array<Omit<ShowcaseVideo, "permission">>;
}

const strip = <T extends { permission: boolean }>(items: T[]): Array<Omit<T, "permission">> =>
  items.filter((item) => item.permission).map((item) => {
    const rest: Partial<T> = { ...item };
    delete rest.permission;
    return rest as Omit<T, "permission">;
  });

/**
 * What the public page gets: only what clients agreed to show, the entered numbers, then the live counts
 * turned on (each with its source), skipping any with nothing to show.
 */
export function publicShowcase(showcase: Showcase, counts: LiveCounts | null): PublicShowcase {
  const live: ShowcaseMetric[] = counts
    ? showcase.live_metrics.flatMap((key) => {
        const value = liveValue(key, counts);
        return value ? [{ id: `live-${key}`, value, label: LIVE_METRICS[key].label, source: LIVE_SOURCE }] : [];
      })
    : [];
  return {
    clients: strip(showcase.clients),
    stories: strip(showcase.stories),
    metrics: [...showcase.metrics, ...live].slice(0, SHOWCASE_LIMITS.metrics),
    videos: strip(showcase.videos),
  };
}

/** Where an upload goes in the public assets bucket. */
export function uploadPath(fileName: string, id: string): string | null {
  const ext = (fileName.split(".").pop() ?? "").toLowerCase();
  if (!["png", "jpg", "jpeg", "webp", "mp4", "webm", "mov"].includes(ext)) return null;
  return `enterprise-showcase/${id}.${ext}`;
}
