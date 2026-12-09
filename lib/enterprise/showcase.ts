// The Enterprise page's proof (rules in showcaseRules.ts): kept as one JSON setting, edited by the superadmin,
// served to the public page with the live counts turned on.

import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  SHOWCASE_SETTING_KEY,
  averageDays,
  parseShowcase,
  publicShowcase,
  uploadPath,
  type LiveCounts,
  type PublicShowcase,
  type Showcase,
} from "@/lib/enterprise/showcaseRules";

/** Uploads are public (the page shows them to anyone), in the public assets bucket. */
export const SHOWCASE_BUCKET = "assets";

export async function loadShowcase(): Promise<Showcase> {
  const { data } = await supabaseAdmin.from("platform_settings").select("value_text").eq("key", SHOWCASE_SETTING_KEY).maybeSingle();
  return parseShowcase((data?.value_text as string | null) ?? null);
}

export async function saveShowcase(showcase: Showcase): Promise<void> {
  const { error } = await supabaseAdmin
    .from("platform_settings")
    .upsert({ key: SHOWCASE_SETTING_KEY, value_text: JSON.stringify(showcase), updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
}

const count = async (query: PromiseLike<{ count: number | null; error: { message: string } | null }>) => {
  const { count: n, error } = await query;
  if (error) throw new Error(error.message);
  return n ?? 0;
};

/** The platform's own numbers, counted now. */
export async function liveCounts(): Promise<LiveCounts> {
  const [studio, delivered, pieces, creators, moves, spans] = await Promise.all([
    count(supabaseAdmin.from("remix_versions").select("id", { count: "exact", head: true }).eq("media_type", "video")),
    count(supabaseAdmin.from("campaigns").select("id", { count: "exact", head: true }).in("status", ["delivered", "completed"])),
    count(supabaseAdmin.from("campaign_deliverables").select("id", { count: "exact", head: true }).eq("status", "approved")),
    count(supabaseAdmin.from("creator_campaign_profiles").select("user_id", { count: "exact", head: true }).eq("open_to_briefs", true)),
    count(supabaseAdmin.from("campaign_events").select("id", { count: "exact", head: true }).eq("actor", "agent")),
    supabaseAdmin.from("campaigns").select("created_at, delivered_at").not("delivered_at", "is", null).order("delivered_at", { ascending: false }).limit(500),
  ]);
  return {
    studio_videos: studio,
    campaigns_delivered: delivered,
    pieces_approved: pieces,
    creators_open: creators,
    days_to_delivery: averageDays((spans.data ?? []) as Array<{ created_at: string; delivered_at: string | null }>),
    agent_moves: moves,
  };
}

/** For the public page: what clients agreed to show, and the live numbers turned on. */
export async function publicShowcaseView(): Promise<PublicShowcase> {
  const showcase = await loadShowcase();
  const counts = showcase.live_metrics.length ? await liveCounts().catch(() => null) : null;
  return publicShowcase(showcase, counts);
}

/** Where the superadmin's browser uploads a logo, poster or video, and the public link it will have. */
export async function showcaseUploadTarget(fileName: string): Promise<{ path: string; token: string; signedUrl: string; publicUrl: string } | null> {
  const path = uploadPath(fileName, randomUUID());
  if (!path) return null;
  const { data, error } = await supabaseAdmin.storage.from(SHOWCASE_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(error?.message ?? "No upload link");
  const { data: pub } = supabaseAdmin.storage.from(SHOWCASE_BUCKET).getPublicUrl(path);
  return { path, token: data.token, signedUrl: data.signedUrl, publicUrl: pub.publicUrl };
}
