// Creative testing: versions of a creative (library files, or the posts they went out as) compared on
// the Decision Layer's score, views or engagement; the team picks the winner when the lead is clear.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { getClientRecord } from "@/lib/enterprise/clients";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { EnterpriseError } from "@/lib/enterprise/errors";
import { leader, variantValue, type Metrics, type TestMetric } from "@/lib/enterprise/performanceRules";
import type { WorkspaceActor } from "@/lib/enterprise/workspace";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const METRICS: TestMetric[] = ["decision_layer", "views", "engagement"];

/** The client's campaign posts that can be a variant (posted, from its campaigns). */
async function clientPosts(ownerId: string, clientName: string) {
  const { data: brands } = await supabaseAdmin.from("campaign_brands").select("id").eq("owner_id", ownerId).eq("name", clientName);
  const brandIds = (brands ?? []).map((b) => b.id as string);
  if (!brandIds.length) return [];
  const { data: campaigns } = await supabaseAdmin.from("campaigns").select("id, name").eq("owner_id", ownerId).in("brand_id", brandIds);
  const names = new Map((campaigns ?? []).map((c) => [c.id as string, c.name as string]));
  if (!names.size) return [];
  const { data: posts } = await supabaseAdmin
    .from("campaign_posts")
    .select("id, campaign_id, platform, caption, permalink, metrics, posted_at")
    .in("campaign_id", [...names.keys()])
    .eq("status", "posted")
    .order("posted_at", { ascending: false })
    .limit(100);
  return ((posts ?? []) as Array<{ id: string; campaign_id: string; platform: string; caption: string; permalink: string | null; metrics: Metrics | null; posted_at: string }>).map((p) => ({
    ...p,
    campaign: names.get(p.campaign_id) ?? null,
  }));
}

export async function listTests(ownerId: string, clientId: string) {
  const client = await getClientRecord(ownerId, clientId);
  if (!client) throw new EnterpriseError(404, "Client not found.");
  const { data: tests } = await supabaseAdmin
    .from("enterprise_creative_tests")
    .select("id, name, campaign_name, metric, status, winner_variant_id, created_at, decided_at")
    .eq("owner_id", ownerId)
    .eq("client_name", client.name)
    .order("created_at", { ascending: false })
    .limit(20);
  const ids = (tests ?? []).map((t) => t.id as string);
  const { data: variants } = ids.length
    ? await supabaseAdmin.from("enterprise_creative_variants").select("id, test_id, label, library_asset_id, post_id").in("test_id", ids)
    : { data: [] as Array<{ id: string; test_id: string; label: string; library_asset_id: string | null; post_id: string | null }> };
  const assetIds = (variants ?? []).map((v) => v.library_asset_id).filter((v): v is string => Boolean(v));
  const postIds = (variants ?? []).map((v) => v.post_id).filter((v): v is string => Boolean(v));
  const [{ data: assets }, { data: posts }] = await Promise.all([
    assetIds.length ? supabaseAdmin.from("library_assets").select("id, score, title, file_name").eq("owner_id", ownerId).in("id", assetIds) : Promise.resolve({ data: [] }),
    postIds.length ? supabaseAdmin.from("campaign_posts").select("id, metrics, permalink, platform").eq("owner_id", ownerId).in("id", postIds) : Promise.resolve({ data: [] }),
  ]);
  const assetMap = new Map(((assets ?? []) as Array<{ id: string; score: number | null; title: string | null; file_name: string | null }>).map((a) => [a.id, a]));
  const postMap = new Map(((posts ?? []) as Array<{ id: string; metrics: Metrics | null; permalink: string | null; platform: string }>).map((p) => [p.id, p]));
  return {
    tests: (tests ?? []).map((t) => {
      const list = (variants ?? [])
        .filter((v) => v.test_id === t.id)
        .map((v) => {
          const asset = v.library_asset_id ? assetMap.get(v.library_asset_id) : undefined;
          const post = v.post_id ? postMap.get(v.post_id) : undefined;
          return {
            id: v.id,
            label: v.label,
            library_asset_id: v.library_asset_id,
            post: post ? { platform: post.platform, permalink: post.permalink, metrics: post.metrics } : null,
            score: asset?.score ?? null,
            value: variantValue(t.metric as TestMetric, { score: asset?.score ?? null, metrics: post?.metrics ?? null }),
          };
        });
      const lead = leader(list);
      return { ...t, variants: list, leader_id: lead.leader?.id ?? null, clear: lead.clear };
    }),
    posts: await clientPosts(ownerId, client.name),
  };
}

/** { name, metric, campaign?, variants: [{ label, library_asset_id?, post_id? }] } — 2 to 6 variants. */
export async function createTest(actor: WorkspaceActor, clientId: string, input: Record<string, unknown>, req: Request) {
  const client = await getClientRecord(actor.ownerId, clientId);
  if (!client) throw new EnterpriseError(404, "Client not found.");
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 120) : "";
  if (!name) throw new EnterpriseError(400, "Name the test, e.g. Summer launch: opening hooks.");
  const metric = METRICS.includes(input.metric as TestMetric) ? (input.metric as TestMetric) : "decision_layer";
  const raw = Array.isArray(input.variants) ? input.variants : [];
  if (raw.length < 2 || raw.length > 6) throw new EnterpriseError(400, "A test has 2 to 6 versions.");
  const variants = raw.map((v, i) => {
    const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    const asset = typeof r.library_asset_id === "string" && UUID.test(r.library_asset_id) ? r.library_asset_id : null;
    const post = typeof r.post_id === "string" && UUID.test(r.post_id) ? r.post_id : null;
    if (!asset && !post) throw new EnterpriseError(400, `Version ${i + 1} needs a library file or a post.`);
    if (metric === "decision_layer" && !asset) throw new EnterpriseError(400, "Comparing Decision Layer scores needs a library file for each version.");
    if (metric !== "decision_layer" && !post) throw new EnterpriseError(400, "Comparing views or engagement needs the post each version went out as.");
    return { label: typeof r.label === "string" && r.label.trim() ? r.label.trim().slice(0, 80) : `Version ${String.fromCharCode(65 + i)}`, library_asset_id: asset, post_id: post };
  });
  const assetIds = variants.map((v) => v.library_asset_id).filter((v): v is string => Boolean(v));
  if (assetIds.length) {
    const { data } = await supabaseAdmin.from("library_assets").select("id").eq("owner_id", actor.ownerId).in("id", assetIds);
    if ((data ?? []).length !== new Set(assetIds).size) throw new EnterpriseError(404, "Some of those files aren't in this library.");
  }
  const postIds = variants.map((v) => v.post_id).filter((v): v is string => Boolean(v));
  if (postIds.length) {
    const { data } = await supabaseAdmin.from("campaign_posts").select("id").eq("owner_id", actor.ownerId).in("id", postIds);
    if ((data ?? []).length !== new Set(postIds).size) throw new EnterpriseError(404, "Some of those posts aren't this workspace's.");
  }
  const { data: test, error } = await supabaseAdmin
    .from("enterprise_creative_tests")
    .insert({
      owner_id: actor.ownerId,
      client_name: client.name,
      campaign_name: typeof input.campaign === "string" && input.campaign.trim() ? input.campaign.trim().slice(0, 80) : null,
      name,
      metric,
      created_by: actor.userId,
    })
    .select("id")
    .single();
  if (error || !test) throw new Error(error?.message ?? "Could not create the test.");
  const { error: variantError } = await supabaseAdmin.from("enterprise_creative_variants").insert(variants.map((v) => ({ ...v, test_id: test.id })));
  if (variantError) throw new Error(variantError.message);
  await logActivity(actor.ownerId, { id: actor.userId, label: actor.label }, { action: "studio.request", client: client.name, targetType: "creative_test", targetId: test.id, detail: { summary: `Creative test "${name}" (${variants.length} versions, by ${metric.replace("_", " ")})` }, ip: requestIp(req) });
  return { id: test.id as string };
}

export async function pickWinner(actor: WorkspaceActor, clientId: string, testId: string, variantId: unknown, req: Request) {
  const client = await getClientRecord(actor.ownerId, clientId);
  if (!client || !UUID.test(testId) || typeof variantId !== "string" || !UUID.test(variantId)) throw new EnterpriseError(404, "Test not found.");
  const { data: variant } = await supabaseAdmin.from("enterprise_creative_variants").select("id, label, test_id").eq("id", variantId).eq("test_id", testId).maybeSingle();
  const { data: test } = await supabaseAdmin.from("enterprise_creative_tests").select("id, name").eq("id", testId).eq("owner_id", actor.ownerId).eq("client_name", client.name).maybeSingle();
  if (!variant || !test) throw new EnterpriseError(404, "Test not found.");
  await supabaseAdmin.from("enterprise_creative_tests").update({ status: "decided", winner_variant_id: variant.id, decided_at: new Date().toISOString() }).eq("id", test.id);
  await logActivity(actor.ownerId, { id: actor.userId, label: actor.label }, { action: "studio.request", client: client.name, targetType: "creative_test", targetId: test.id, detail: { summary: `"${test.name}": ${variant.label} won` }, ip: requestIp(req) });
  return { ok: true };
}
