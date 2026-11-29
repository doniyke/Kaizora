// Creative performance feedback: how posted campaign pieces are doing, read back from the platforms by
// the campaign sweep, and shown to the brief agent so new briefs build on what worked.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { SOCIAL_PROVIDERS, freshCredentials, type ConnectionRow } from "@/lib/campaigns/social";
import { performanceLines } from "@/lib/enterprise/performanceRules";
import type { Platform } from "@/lib/campaigns/catalog";

const REFRESH_EVERY_MS = 12 * 60 * 60_000;
const READ_FOR_DAYS = 60;

/** Refresh the numbers of posts published in the last 60 days, the stalest first. Returns how many were read. */
export async function refreshPostMetrics(limit = 25): Promise<number> {
  const { data: posts } = await supabaseAdmin
    .from("campaign_posts")
    .select("id, platform, external_id, connection_id, metrics_at")
    .eq("status", "posted")
    .not("external_id", "is", null)
    .not("connection_id", "is", null)
    .gte("posted_at", new Date(Date.now() - READ_FOR_DAYS * 86_400_000).toISOString())
    .or(`metrics_at.is.null,metrics_at.lt.${new Date(Date.now() - REFRESH_EVERY_MS).toISOString()}`)
    .order("metrics_at", { ascending: true, nullsFirst: true })
    .limit(limit);
  let read = 0;
  for (const post of (posts ?? []) as Array<{ id: string; platform: Platform; external_id: string; connection_id: string }>) {
    const provider = SOCIAL_PROVIDERS[post.platform];
    const now = new Date().toISOString();
    try {
      if (!provider?.metrics) throw new Error("This platform doesn't report numbers yet.");
      const { data: connection } = await supabaseAdmin.from("social_connections").select("*").eq("id", post.connection_id).maybeSingle();
      if (!connection || connection.status !== "active") throw new Error("Reconnect the account to read how the post is doing.");
      const metrics = await provider.metrics(await freshCredentials(connection as ConnectionRow), post.external_id);
      await supabaseAdmin.from("campaign_posts").update({ metrics, metrics_at: now, metrics_error: null }).eq("id", post.id);
      read += 1;
    } catch (error) {
      // A missing permission or a removed post is noted on the post; the connection itself isn't touched.
      await supabaseAdmin
        .from("campaign_posts")
        .update({ metrics_at: now, metrics_error: (error instanceof Error ? error.message : String(error)).slice(0, 300) })
        .eq("id", post.id);
    }
  }
  return read;
}

/** The best-performing posts for this brand, as lines for the brief agent (none before any numbers come in). */
export async function brandPerformance(ownerId: string, brandId: string | null): Promise<string[]> {
  if (!brandId) return [];
  const { data: campaigns } = await supabaseAdmin.from("campaigns").select("id").eq("owner_id", ownerId).eq("brand_id", brandId).limit(200);
  const ids = (campaigns ?? []).map((c) => c.id as string);
  if (ids.length === 0) return [];
  const { data: posts } = await supabaseAdmin
    .from("campaign_posts")
    .select("platform, caption, metrics, posted_at")
    .in("campaign_id", ids)
    .eq("status", "posted")
    .not("metrics", "is", null)
    .order("posted_at", { ascending: false })
    .limit(100);
  return performanceLines((posts ?? []) as Parameters<typeof performanceLines>[0]);
}
