// Whole-campaign localization: every Studio result of a client (or one of its campaigns) dubbed into
// several languages in one go. Runs in the background one dub at a time (the Studio's own dubbing, so
// the same price per started minute and the same consent record), and can be resumed.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { createDub } from "@/lib/remix/dubbing";
import { DUB_LANGUAGES, type DubLanguage } from "@/lib/remix/dubRules";
import { ProjectError } from "@/lib/remix/projects";
import { createNotification } from "@/lib/notifications";
import { getClientRecord } from "@/lib/enterprise/clients";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { EnterpriseError } from "@/lib/enterprise/errors";
import type { WorkspaceActor } from "@/lib/enterprise/workspace";

const MAX_ITEMS = 200;
const running = new Set<string>();

export async function startLocalization(actor: WorkspaceActor, clientId: string, input: Record<string, unknown>, req: Request) {
  const client = await getClientRecord(actor.ownerId, clientId);
  if (!client) throw new EnterpriseError(404, "Client not found.");
  if (input.voice_consent !== true) throw new EnterpriseError(400, "Confirm you have the speakers' permission to dub their voices.");
  const languages = Array.from(new Set(Array.isArray(input.languages) ? input.languages : [])).filter((l): l is DubLanguage =>
    (DUB_LANGUAGES as readonly string[]).includes(l as string),
  );
  if (languages.length === 0) throw new EnterpriseError(400, "Choose at least one language.");
  const campaign = typeof input.campaign === "string" && input.campaign.trim() ? input.campaign.trim().slice(0, 80) : null;

  let projectQuery = supabaseAdmin.from("remix_projects").select("id").eq("owner_id", actor.ownerId).eq("client_name", client.name).limit(100);
  if (campaign) projectQuery = projectQuery.eq("campaign_name", campaign);
  const { data: projects } = await projectQuery;
  const projectIds = (projects ?? []).map((p) => p.id as string);
  if (projectIds.length === 0) throw new EnterpriseError(409, "There are no Studio projects to localize here yet.");

  // The newest video or audio result of each project.
  const { data: versions } = await supabaseAdmin
    .from("remix_versions")
    .select("id, project_id, media_type, created_at")
    .eq("owner_id", actor.ownerId)
    .in("project_id", projectIds)
    .in("media_type", ["video", "audio"])
    .order("created_at", { ascending: false })
    .limit(2000);
  const latest = new Map<string, string>();
  for (const v of (versions ?? []) as Array<{ id: string; project_id: string }>) if (!latest.has(v.project_id)) latest.set(v.project_id, v.id);
  if (latest.size === 0) throw new EnterpriseError(409, "None of these Studio projects has a video or audio result to dub.");
  const items = [...latest.entries()].flatMap(([projectId, versionId]) => languages.map((language) => ({ project_id: projectId, version_id: versionId, language })));
  if (items.length > MAX_ITEMS) throw new EnterpriseError(400, `That's ${items.length} dubs. Localize up to ${MAX_ITEMS} at a time: choose fewer languages or one campaign.`);

  const { data: batch, error } = await supabaseAdmin
    .from("enterprise_localizations")
    .insert({ owner_id: actor.ownerId, client_name: client.name, campaign_name: campaign, languages, created_by: actor.userId })
    .select("id")
    .single();
  if (error || !batch) throw new Error(error?.message ?? "Could not start the localization.");
  const { error: itemsError } = await supabaseAdmin.from("enterprise_localization_items").insert(items.map((item) => ({ ...item, localization_id: batch.id })));
  if (itemsError) throw new Error(itemsError.message);
  await logActivity(actor.ownerId, { id: actor.userId, label: actor.label }, {
    action: "studio.request",
    client: client.name,
    targetType: "localization",
    targetId: batch.id,
    detail: { summary: `Localized ${latest.size} results into ${languages.join(", ")}${campaign ? ` (${campaign})` : ""}` },
    ip: requestIp(req),
  });
  return { id: batch.id as string, results: latest.size, dubs: items.length };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Work through a batch's queued dubs, one at a time. Safe to call again: a batch runs once per server. */
export async function runLocalization(localizationId: string): Promise<void> {
  if (running.has(localizationId)) return;
  running.add(localizationId);
  try {
    const { data: batch } = await supabaseAdmin.from("enterprise_localizations").select("id, owner_id, client_name, created_by, status").eq("id", localizationId).maybeSingle();
    if (!batch || batch.status === "cancelled") return;
    for (;;) {
      const { data: next } = await supabaseAdmin
        .from("enterprise_localization_items")
        .select("id, project_id, version_id, language")
        .eq("localization_id", localizationId)
        .in("status", ["queued", "running"])
        .order("updated_at")
        .limit(1)
        .maybeSingle();
      if (!next) break;
      await supabaseAdmin.from("enterprise_localization_items").update({ status: "running", updated_at: new Date().toISOString() }).eq("id", next.id);
      let attempts = 0;
      for (;;) {
        try {
          const result = await createDub(batch.owner_id as string, { kind: "version", projectId: next.project_id, id: next.version_id }, { language: next.language, voiceConsent: true });
          await supabaseAdmin.from("enterprise_localization_items").update({ status: "done", credits: result.charged ?? 0, error: null, updated_at: new Date().toISOString() }).eq("id", next.id);
          break;
        } catch (error) {
          // Another dub for this account is running (the Studio's own): wait and try again.
          if (error instanceof ProjectError && error.status === 429 && attempts < 20) {
            attempts += 1;
            await pause(30_000);
            continue;
          }
          const message = error instanceof Error ? error.message : String(error);
          await supabaseAdmin
            .from("enterprise_localization_items")
            .update({ status: error instanceof ProjectError && error.status === 402 ? "skipped" : "failed", error: message.slice(0, 300), updated_at: new Date().toISOString() })
            .eq("id", next.id);
          // Out of credits: the rest would fail the same way.
          if (error instanceof ProjectError && error.status === 402) {
            await supabaseAdmin.from("enterprise_localization_items").update({ status: "skipped", error: "Not enough credits.", updated_at: new Date().toISOString() }).eq("localization_id", localizationId).eq("status", "queued");
          }
          break;
        }
      }
    }
    const { data: failed } = await supabaseAdmin.from("enterprise_localization_items").select("id").eq("localization_id", localizationId).in("status", ["failed", "skipped"]).limit(1);
    const status = (failed ?? []).length ? "done_with_errors" : "done";
    await supabaseAdmin.from("enterprise_localizations").update({ status, finished_at: new Date().toISOString() }).eq("id", localizationId);
    if (batch.created_by) {
      await createNotification({
        user_id: batch.created_by as string,
        type: "enterprise_update",
        title: status === "done" ? `Localization finished: ${batch.client_name}` : `Localization finished with some problems: ${batch.client_name}`,
        link: "/agency/clients",
      });
    }
  } finally {
    running.delete(localizationId);
  }
}

export async function listLocalizations(ownerId: string, clientName: string) {
  const { data: batches } = await supabaseAdmin
    .from("enterprise_localizations")
    .select("id, client_name, campaign_name, languages, status, created_at, finished_at")
    .eq("owner_id", ownerId)
    .eq("client_name", clientName)
    .order("created_at", { ascending: false })
    .limit(10);
  const ids = (batches ?? []).map((b) => b.id as string);
  const { data: items } = ids.length
    ? await supabaseAdmin.from("enterprise_localization_items").select("localization_id, status, credits, error").in("localization_id", ids)
    : { data: [] as Array<{ localization_id: string; status: string; credits: number | null; error: string | null }> };
  return (batches ?? []).map((b) => {
    const mine = (items ?? []).filter((i) => i.localization_id === b.id);
    return {
      ...b,
      total: mine.length,
      done: mine.filter((i) => i.status === "done").length,
      failed: mine.filter((i) => i.status === "failed" || i.status === "skipped").length,
      credits: mine.reduce((sum, i) => sum + (i.credits ?? 0), 0),
      errors: Array.from(new Set(mine.map((i) => i.error).filter(Boolean))).slice(0, 3),
    };
  });
}
