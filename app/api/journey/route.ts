import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { cleanBatch, deviceOf, isBot } from "@/lib/analytics/journeyRules";
import { createRateLimiter } from "@/lib/agency/mcpRateLimit";

// User journeys (lib/analytics/journeyRules.ts): the browser's batches of pages opened, time on them and clicks.
// Open to visitors (that's most of a funnel); who someone is comes only from a verified sign-in, never the body.

// A browser sends a batch about every 10 seconds; anything far beyond that isn't a person browsing.
const perAddress = createRateLimiter(120, 60_000);
const perVisitor = createRateLimiter(30, 60_000);

const tokens = new Map<string, { userId: string | null; until: number }>();

async function userFrom(req: NextRequest): Promise<string | null> {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const known = tokens.get(token);
  if (known && known.until > Date.now()) return known.userId;
  const { data } = await supabaseAdmin.auth.getUser(token);
  const userId = data?.user?.id ?? null;
  tokens.set(token, { userId, until: Date.now() + 10 * 60_000 });
  if (tokens.size > 5000) tokens.delete(tokens.keys().next().value as string);
  return userId;
}

/** POST /api/journey { visitor, session, items: [...] } */
export async function POST(req: NextRequest) {
  const agent = req.headers.get("user-agent");
  if (isBot(agent)) return new NextResponse(null, { status: 204 });
  const address = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  if (!perAddress.take(address).ok) return new NextResponse(null, { status: 204 });
  const batch = cleanBatch(await req.json().catch(() => null), Date.now());
  if (!batch || batch.items.length === 0 || !perVisitor.take(batch.visitor).ok) return new NextResponse(null, { status: 204 });
  try {
    const userId = await userFrom(req);
    const device = deviceOf(agent);
    const base = { visitor_id: batch.visitor, session_id: batch.session, user_id: userId };
    const views = batch.items.flatMap((item) =>
      item.type === "view"
        ? [{ ...base, id: item.id, path: item.path, from_path: item.from_path, seq: item.seq, entered_at: item.at, referrer_host: item.referrer_host ?? null, utm: item.utm ?? null, device }]
        : [],
    );
    const events = batch.items.flatMap((item) =>
      item.type === "event" ? [{ ...base, path: item.path, name: item.name, label: item.label ?? null, target: item.target ?? null, at: item.at }] : [],
    );
    // An account without its profile row yet (journey_* reference profiles): keep the rows, without the account.
    const anonymous = <T extends { user_id: string | null }>(rows: T[]) => rows.map((row) => ({ ...row, user_id: null }));
    if (views.length > 0) {
      const { error } = await supabaseAdmin.from("journey_views").upsert(views, { onConflict: "id", ignoreDuplicates: true });
      if (error?.code === "23503") await supabaseAdmin.from("journey_views").upsert(anonymous(views), { onConflict: "id", ignoreDuplicates: true });
      else if (error) throw error;
    }
    if (events.length > 0) {
      const { error } = await supabaseAdmin.from("journey_events").insert(events);
      if (error?.code === "23503") await supabaseAdmin.from("journey_events").insert(anonymous(events));
      else if (error) throw error;
    }
    // Leaving a page: its time on screen, only on this visitor's own row.
    for (const item of batch.items) {
      if (item.type !== "leave") continue;
      await supabaseAdmin.from("journey_views").update({ active_ms: item.active_ms, left_at: item.at }).eq("id", item.id).eq("visitor_id", batch.visitor);
    }
  } catch (error) {
    // Analytics never gets in anyone's way.
    console.error("[journey]", error);
  }
  return new NextResponse(null, { status: 204 });
}
