// User journeys (Charles 2026-12-09: "What pages the users visit, how long they are there, what actions they take,
// where they go first, where they go next. average time users spend on each page… This will help us fine tune our
// sales funnel for individual creators and businesses alike."). First-party only: the page (ids masked), the time it
// was actually on screen, and what was clicked by its label. Never what anyone types. Pure: the node:test suite and
// the browser both load this file.

/** A visit ends after this long with nothing happening. */
export const SESSION_IDLE_MS = 30 * 60_000;
/** Time on one page counts up to this much (a tab left open overnight isn't 8 hours of reading). */
export const MAX_ACTIVE_MS = 30 * 60_000;
export const MAX_BATCH = 50;
export const LABEL_MAX = 60;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** "/campaigns/3f2c…/review?x=1" → "/campaigns/:id/review". Ids, long numbers and tokens are masked; no query. */
export function normalizePath(raw: string): string {
  let path = raw.split(/[?#]/)[0] || "/";
  if (!path.startsWith("/")) path = `/${path}`;
  path = path
    .replace(UUID, ":id")
    .split("/")
    .map((part) => (/^\d{3,}$/.test(part) || /^[A-Za-z0-9_-]{24,}$/.test(part) ? ":id" : part))
    .join("/");
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return path.slice(0, 200) || "/";
}

/** Pages that aren't part of anyone's journey: the admin, and the API. */
export function isTracked(path: string): boolean {
  return !/^\/(superadmin|api|_next)(\/|$)/.test(path);
}

/** A button's or link's label, as the person read it: one line, no digits runs that could be an amount or a code. */
export function clickLabel(text: string | null | undefined): string | null {
  if (!text) return null;
  const label = text.replace(/\s+/g, " ").trim();
  if (!label || /@/.test(label)) return null;
  return label.replace(/\d{4,}/g, "…").slice(0, LABEL_MAX);
}

export function isBot(userAgent: string | null): boolean {
  return !userAgent || /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|embedly|monitor/i.test(userAgent);
}

export function deviceOf(userAgent: string | null): "mobile" | "tablet" | "desktop" {
  if (!userAgent) return "desktop";
  if (/ipad|tablet/i.test(userAgent)) return "tablet";
  return /mobi|android|iphone/i.test(userAgent) ? "mobile" : "desktop";
}

/** Where a visit came from, as a host ("google.com"), or null for direct and our own pages. */
export function referrerHost(referrer: string | null | undefined, ownHost: string): string | null {
  if (!referrer) return null;
  try {
    const host = new URL(referrer).hostname.replace(/^www\./, "");
    return host && host !== ownHost.replace(/^www\./, "") ? host.slice(0, 120) : null;
  } catch {
    return null;
  }
}

// ── What arrives ────────────────────────────────────────────────────────────

export type JourneyItem =
  | { type: "view"; id: string; path: string; seq: number; from_path: string | null; at: string; referrer_host?: string | null; utm?: Record<string, string> | null }
  | { type: "leave"; id: string; active_ms: number; at: string }
  | { type: "event"; path: string; name: string; label?: string | null; target?: string | null; at: string };

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;

function isoOrNow(value: unknown, now: number): string {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  // A clock a day off, or a replayed batch, is recorded at the server's time.
  return Number.isFinite(at) && Math.abs(at - now) < 86_400_000 ? new Date(at).toISOString() : new Date(now).toISOString();
}

/** One batch from the browser, checked: unknown shapes are dropped, never trusted. */
export function cleanBatch(body: unknown, now: number): { visitor: string; session: string; items: JourneyItem[] } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.visitor !== "string" || !ID.test(b.visitor) || typeof b.session !== "string" || !ID.test(b.session)) return null;
  const raw = Array.isArray(b.items) ? b.items.slice(0, MAX_BATCH) : [];
  const items: JourneyItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    if (e.type === "view" && typeof e.id === "string" && ID.test(e.id) && typeof e.path === "string") {
      const path = normalizePath(e.path);
      if (!isTracked(path)) continue;
      const utm =
        e.utm && typeof e.utm === "object"
          ? Object.fromEntries(
              Object.entries(e.utm as Record<string, unknown>)
                .filter(([key, value]) => ["source", "medium", "campaign"].includes(key) && typeof value === "string")
                .map(([key, value]) => [key, String(value).slice(0, 80)]),
            )
          : null;
      items.push({
        type: "view",
        id: e.id,
        path,
        seq: Number.isInteger(e.seq) && (e.seq as number) > 0 ? Math.min(e.seq as number, 10_000) : 1,
        from_path: typeof e.from_path === "string" ? normalizePath(e.from_path) : null,
        at: isoOrNow(e.at, now),
        referrer_host: typeof e.referrer_host === "string" ? e.referrer_host.slice(0, 120) : null,
        utm: utm && Object.keys(utm).length > 0 ? utm : null,
      });
    } else if (e.type === "leave" && typeof e.id === "string" && ID.test(e.id)) {
      const ms = Number(e.active_ms);
      items.push({ type: "leave", id: e.id, active_ms: Number.isFinite(ms) ? Math.max(0, Math.min(Math.round(ms), MAX_ACTIVE_MS)) : 0, at: isoOrNow(e.at, now) });
    } else if (e.type === "event" && typeof e.name === "string" && EVENT_NAME.test(e.name) && typeof e.path === "string") {
      const path = normalizePath(e.path);
      if (!isTracked(path)) continue;
      items.push({
        type: "event",
        path,
        name: e.name,
        label: clickLabel(typeof e.label === "string" ? e.label : null),
        target: typeof e.target === "string" ? normalizePath(e.target) : null,
        at: isoOrNow(e.at, now),
      });
    }
  }
  return { visitor: b.visitor, session: b.session, items };
}

// ── What the report shows ───────────────────────────────────────────────────

export interface ViewRow {
  session_id: string;
  visitor_id: string;
  user_id: string | null;
  path: string;
  from_path: string | null;
  seq: number;
  active_ms: number | null;
  entered_at: string;
  referrer_host: string | null;
  device: string | null;
}

export interface EventRow {
  session_id: string;
  visitor_id: string;
  user_id: string | null;
  path: string;
  name: string;
  label: string | null;
  at: string;
}

export type Audience = "all" | "visitors" | "creators" | "businesses";

/** Who a session belongs to: never signed in, a creator account, or a business (an agency or Enterprise workspace). */
export function audienceOf(userIds: ReadonlySet<string>, businesses: ReadonlySet<string>): Exclude<Audience, "all"> {
  for (const id of userIds) if (businesses.has(id)) return "businesses";
  return userIds.size > 0 ? "creators" : "visitors";
}

/** The steps of each funnel: a page reached (a prefix) or an event recorded. */
export interface FunnelStep {
  label: string;
  page?: string;
  event?: string[];
}

export const FUNNELS: Record<"creators" | "businesses", FunnelStep[]> = {
  creators: [
    { label: "Visited KAIZORA", page: "/" },
    { label: "Saw pricing", page: "/pricing" },
    { label: "Signed up", event: ["signup"] },
    { label: "Opened the Remix Studio", page: "/remix" },
    { label: "Bought credits or a plan", event: ["credits_bought", "plan_started"] },
  ],
  businesses: [
    { label: "Saw the Enterprise page", page: "/enterprise" },
    { label: "Watched the demo", page: "/enterprise/demo" },
    { label: "Asked us or started a pilot", event: ["enterprise_contact", "pilot_checkout"] },
    { label: "Pilot switched on", event: ["pilot_started"] },
    { label: "Started a campaign", event: ["campaign_created"] },
  ],
};

const startsWithPage = (path: string, page: string) => page === "/" || path === page || path.startsWith(`${page}/`);

/** How many visitors reached each step, in order (a step counts only after the one before it). */
export function funnel(steps: FunnelStep[], views: ViewRow[], events: EventRow[]): Array<{ label: string; reached: number }> {
  const byVisitor = new Map<string, Array<{ at: number; path?: string; event?: string }>>();
  const push = (visitor: string, item: { at: number; path?: string; event?: string }) => {
    const list = byVisitor.get(visitor) ?? [];
    list.push(item);
    byVisitor.set(visitor, list);
  };
  for (const v of views) push(v.visitor_id, { at: Date.parse(v.entered_at), path: v.path });
  for (const e of events) push(e.visitor_id, { at: Date.parse(e.at), event: e.name });
  const reached = steps.map(() => 0);
  for (const timeline of byVisitor.values()) {
    timeline.sort((a, b) => a.at - b.at);
    let step = 0;
    const hits = (item: { path?: string; event?: string }, want: FunnelStep) =>
      want.page ? item.path !== undefined && startsWithPage(item.path, want.page) : item.event !== undefined && want.event!.includes(item.event);
    for (const item of timeline) {
      // One page can be more than one step (landing on /pricing is both "visited" and "saw pricing").
      while (step < steps.length && hits(item, steps[step])) {
        reached[step] += 1;
        step += 1;
      }
    }
  }
  return steps.map((s, i) => ({ label: s.label, reached: reached[i] }));
}

export interface JourneyReport {
  totals: { visitors: number; sessions: number; signed_in: number; views: number; pages_per_session: number; avg_session_ms: number };
  landing: Array<{ path: string; sessions: number; bounce_rate: number }>;
  pages: Array<{ path: string; views: number; visitors: number; avg_active_ms: number | null; exits: number }>;
  next: Array<{ from: string; to: string; count: number }>;
  actions: Array<{ path: string; name: string; label: string | null; count: number }>;
  sources: Array<{ source: string; sessions: number }>;
  devices: Array<{ device: string; sessions: number }>;
  funnels: { creators: Array<{ label: string; reached: number }>; businesses: Array<{ label: string; reached: number }> };
  journeys: Array<{ session_id: string; audience: Exclude<Audience, "all">; started_at: string; steps: Array<{ path: string; active_ms: number | null }> }>;
}

/** 83_000 → "1m 23s"; nothing or zero → "—". */
export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !(ms > 0)) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const average = (values: number[]) => (values.length > 0 ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null);

/** The whole report for a period, for one audience (or all). */
export function journeyReport(allViews: ViewRow[], allEvents: EventRow[], businesses: ReadonlySet<string>, audience: Audience, limit = 25): JourneyReport {
  // Who each session is: any signed-in moment in it counts.
  const usersBySession = new Map<string, Set<string>>();
  for (const row of [...allViews, ...allEvents]) {
    const set = usersBySession.get(row.session_id) ?? new Set<string>();
    if (row.user_id) set.add(row.user_id);
    usersBySession.set(row.session_id, set);
  }
  const audienceBySession = new Map<string, Exclude<Audience, "all">>();
  for (const [session, users] of usersBySession) audienceBySession.set(session, audienceOf(users, businesses));
  const keep = (session: string) => audience === "all" || audienceBySession.get(session) === audience;
  const views = allViews.filter((v) => keep(v.session_id));
  const events = allEvents.filter((e) => keep(e.session_id));

  const sessions = new Map<string, ViewRow[]>();
  for (const v of views) sessions.set(v.session_id, [...(sessions.get(v.session_id) ?? []), v]);
  for (const list of sessions.values()) list.sort((a, b) => a.seq - b.seq || Date.parse(a.entered_at) - Date.parse(b.entered_at));

  const landing = new Map<string, { sessions: number; bounces: number }>();
  const exits = new Map<string, number>();
  const sources = new Map<string, number>();
  const devices = new Map<string, number>();
  const sessionMs: number[] = [];
  for (const list of sessions.values()) {
    const first = list[0];
    const l = landing.get(first.path) ?? { sessions: 0, bounces: 0 };
    l.sessions += 1;
    if (list.length === 1) l.bounces += 1;
    landing.set(first.path, l);
    const last = list[list.length - 1];
    exits.set(last.path, (exits.get(last.path) ?? 0) + 1);
    sources.set(first.referrer_host ?? "Direct", (sources.get(first.referrer_host ?? "Direct") ?? 0) + 1);
    devices.set(first.device ?? "desktop", (devices.get(first.device ?? "desktop") ?? 0) + 1);
    sessionMs.push(list.reduce((sum, v) => sum + (v.active_ms ?? 0), 0));
  }

  const pages = new Map<string, { views: number; visitors: Set<string>; active: number[] }>();
  const next = new Map<string, number>();
  for (const v of views) {
    const p = pages.get(v.path) ?? { views: 0, visitors: new Set<string>(), active: [] };
    p.views += 1;
    p.visitors.add(v.visitor_id);
    if (v.active_ms !== null && v.active_ms > 0) p.active.push(v.active_ms);
    pages.set(v.path, p);
  }
  for (const list of sessions.values()) {
    for (let i = 1; i < list.length; i += 1) {
      if (list[i - 1].path === list[i].path) continue;
      const key = `${list[i - 1].path}\u0000${list[i].path}`;
      next.set(key, (next.get(key) ?? 0) + 1);
    }
  }
  const actions = new Map<string, { path: string; name: string; label: string | null; count: number }>();
  for (const e of events) {
    const key = `${e.path}\u0000${e.name}\u0000${e.label ?? ""}`;
    const a = actions.get(key) ?? { path: e.path, name: e.name, label: e.label, count: 0 };
    a.count += 1;
    actions.set(key, a);
  }

  const signedIn = new Set<string>();
  for (const row of [...views, ...events]) if (row.user_id) signedIn.add(row.user_id);
  const top = <T,>(rows: T[], by: (row: T) => number) => rows.sort((a, b) => by(b) - by(a)).slice(0, limit);

  const recent = [...sessions.entries()]
    .sort((a, b) => Date.parse(b[1][0].entered_at) - Date.parse(a[1][0].entered_at))
    .slice(0, 20)
    .map(([session_id, list]) => ({
      session_id,
      audience: audienceBySession.get(session_id) ?? "visitors",
      started_at: list[0].entered_at,
      steps: list.slice(0, 30).map((v) => ({ path: v.path, active_ms: v.active_ms })),
    }));

  return {
    totals: {
      visitors: new Set(views.map((v) => v.visitor_id)).size,
      sessions: sessions.size,
      signed_in: signedIn.size,
      views: views.length,
      pages_per_session: sessions.size > 0 ? Math.round((views.length / sessions.size) * 10) / 10 : 0,
      avg_session_ms: average(sessionMs) ?? 0,
    },
    landing: top(
      [...landing.entries()].map(([path, l]) => ({ path, sessions: l.sessions, bounce_rate: Math.round((l.bounces / l.sessions) * 100) / 100 })),
      (r) => r.sessions,
    ),
    pages: top(
      [...pages.entries()].map(([path, p]) => ({ path, views: p.views, visitors: p.visitors.size, avg_active_ms: average(p.active), exits: exits.get(path) ?? 0 })),
      (r) => r.views,
    ),
    next: top(
      [...next.entries()].map(([key, count]) => {
        const [from, to] = key.split("\u0000");
        return { from, to, count };
      }),
      (r) => r.count,
    ),
    actions: top([...actions.values()], (r) => r.count),
    sources: top([...sources.entries()].map(([source, n]) => ({ source, sessions: n })), (r) => r.sessions),
    devices: [...devices.entries()].map(([device, n]) => ({ device, sessions: n })).sort((a, b) => b.sessions - a.sessions),
    funnels: { creators: funnel(FUNNELS.creators, views, events), businesses: funnel(FUNNELS.businesses, views, events) },
    journeys: recent,
  };
}
