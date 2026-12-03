import { supabaseAdmin } from "@/lib/supabaseServer";
import { overallFidelity } from "@/lib/remix/checkRules";
import { ProjectError, assertUuid, listProjects } from "@/lib/remix/projects";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import type { Blueprint } from "@/lib/remix/blueprintRules";
import {
  blueprintToInput,
  buildVersionTree,
  cleanVersionLabel,
  summarizeChecks,
} from "@/lib/remix/versionRules";
import { buildVersionMetadata, fallbackFromOf, madeOf } from "@/lib/remix/metadataRules";
import { fallbackNote } from "@/lib/remix/fallbackNotes";

const VERSION_COLUMNS =
  "id, project_id, owner_id, parent_version_id, job_id, blueprint_id, media_type, output_path, validation, label, saved_asset_id, created_at";

async function assertProjectOwner(userId: string, projectId: string) {
  const { data, error } = await supabaseAdmin
    .from("remix_projects")
    .select("id, owner_id")
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.owner_id !== userId) throw new ProjectError(404, "Project not found.");
}

const signedOutputUrl = (path: string) => storageFileUrl(REMIX_OUTPUTS_BUCKET, path);

/**
 * The owner's Remix Studio projects for the Remix page: newest first, each
 * with its latest result (a short-lived preview link), its version count and
 * any job still running, so a project can always be found and reopened.
 */
export async function listProjectsForStudio(userId: string, keep = 24, limit = 50) {
  // Look further back than we show, so a run of empty drafts (each "New project"
  // visit makes one) never pushes finished work off the Remix page.
  const scanned = await listProjects(userId, limit);
  const ids = scanned.map((p) => p.id);
  if (ids.length === 0) return [];
  const { data: versions, error } = await supabaseAdmin
    .from("remix_versions")
    .select("project_id, media_type, output_path, created_at")
    .eq("owner_id", userId)
    .in("project_id", ids)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const latest = new Map<string, { media_type: string; output_path: string }>();
  const counts = new Map<string, number>();
  for (const v of versions ?? []) {
    counts.set(v.project_id, (counts.get(v.project_id) ?? 0) + 1);
    if (!latest.has(v.project_id)) latest.set(v.project_id, v);
  }
  const made = scanned.filter((p) => (counts.get(p.id) ?? 0) > 0 || p.active_job).slice(0, keep);
  const drafts = scanned.filter((p) => !(counts.get(p.id) ?? 0) && !p.active_job).slice(0, keep);
  const shown = new Set([...made, ...drafts].map((p) => p.id));
  const projects = scanned.filter((p) => shown.has(p.id));
  return Promise.all(
    projects.map(async (p) => {
      const v = latest.get(p.id);
      return {
        id: p.id,
        title: p.title,
        updated_at: p.updated_at,
        active_job: p.active_job,
        versions: counts.get(p.id) ?? 0,
        latest: v ? { media_type: v.media_type, preview_url: await signedOutputUrl(v.output_path) } : null,
      };
    }),
  );
}

/** Every version of a project as a branch tree, with previews and check summaries. */
export async function listVersions(userId: string, projectId: string) {
  const pid = assertUuid(projectId, "project id");
  await assertProjectOwner(userId, pid);

  const { data, error } = await supabaseAdmin
    .from("remix_versions")
    .select(VERSION_COLUMNS)
    .eq("project_id", pid)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const rows = await Promise.all(
    (data || []).map(async (v) => ({
      id: v.id,
      parent_version_id: v.parent_version_id,
      /** The generation that made it; null for a tool's copy (a join, an upscale, captions). */
      job_id: v.job_id,
      created_at: v.created_at,
      label: v.label,
      media_type: v.media_type,
      saved_asset_id: v.saved_asset_id,
      checks: summarizeChecks(v.validation as Record<string, { verdict?: string }>),
      // The overall AI rating, shown on each version (the creator compares them at a glance).
      fidelity: overallFidelity(v.validation as never),
      preview_url: await signedOutputUrl(v.output_path),
    })),
  );
  return { versions: buildVersionTree(rows), count: rows.length };
}

/**
 * One version with everything the compare view and "Make changes" need:
 * full check results, the references it was made from, and the editable
 * Keep / Change / Add input of its blueprint.
 */
export async function getVersion(userId: string, projectId: string, versionId: string) {
  const pid = assertUuid(projectId, "project id");
  await assertProjectOwner(userId, pid);

  const { data: v, error } = await supabaseAdmin
    .from("remix_versions")
    .select(VERSION_COLUMNS)
    .eq("id", assertUuid(versionId, "version id"))
    .eq("project_id", pid)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!v || v.owner_id !== userId) throw new ProjectError(404, "Version not found.");

  const [{ data: bp }, { data: refs }, { data: gens }] = await Promise.all([
    v.blueprint_id
      ? supabaseAdmin.from("remix_blueprints").select("blueprint").eq("id", v.blueprint_id).maybeSingle()
      : Promise.resolve({ data: null }),
    supabaseAdmin
      .from("remix_references")
      .select("id, role, position, media_type, storage_bucket, storage_path")
      .eq("project_id", pid)
      .order("position", { ascending: true }),
    v.job_id
      ? supabaseAdmin.from("remix_job_steps").select("kind, output").eq("job_id", v.job_id).in("kind", ["generate", "store"]).eq("status", "done")
      : Promise.resolve({ data: [] }),
  ]);

  const blueprint = (bp?.blueprint as Blueprint | undefined) ?? null;
  // Never silent (§8): a backup model or method made this result.
  // This version's own try (its store step); older jobs without that fall back to the whole job.
  const own = (gens ?? []).find((g) => g.kind === "store" && (g.output as { path?: string } | null)?.path === v.output_path);
  const fallbackFrom = own
    ? fallbackFromOf(own.output)
    : [...new Set((gens ?? []).filter((g) => g.kind === "generate").flatMap((g) => fallbackFromOf(g.output)))];
  // Which pictures this result was given, and why (Charles 2026-11-14: "How do we know which image Wan gets").
  // No model names on screen (Charles 2026-11-14: "Not sure if I want the user to see which models"; he
  // checks fal's logs): the model stays in the job's step data for debugging only.
  const made = madeOf(own?.output) ?? madeOf((gens ?? []).find((g) => g.kind === "generate")?.output);
  return {
    version: {
      id: v.id,
      parent_version_id: v.parent_version_id,
      label: v.label,
      media_type: v.media_type,
      saved_asset_id: v.saved_asset_id,
      created_at: v.created_at,
      validation: v.validation,
      checks: summarizeChecks(v.validation as Record<string, { verdict?: string }>),
      // The overall AI rating, shown on each version (the creator compares them at a glance).
      fidelity: overallFidelity(v.validation as never),
      preview_url: await signedOutputUrl(v.output_path),
    },
    references: await Promise.all(
      (refs || []).map(async (r) => ({
        id: r.id,
        role: r.role,
        position: r.position,
        media_type: r.media_type,
        preview_url: await storageFileUrl(r.storage_bucket, r.storage_path),
      })),
    ),
    blueprint,
    /** Pre-fill for "Make changes" (new blueprint + job with parentVersionId). */
    refineInput: blueprint ? blueprintToInput(blueprint) : null,
    limitations: blueprint?.limitations ?? [],
    generation: {
      fallbackFrom,
      note: made?.note ?? fallbackNote(fallbackFrom),
      pictureIds: made?.pictureIds ?? [],
    },
  };
}

export async function updateVersionLabel(
  userId: string,
  projectId: string,
  versionId: string,
  label: unknown,
) {
  const pid = assertUuid(projectId, "project id");
  await assertProjectOwner(userId, pid);
  const cleaned = cleanVersionLabel(label);
  if (cleaned === undefined) throw new ProjectError(400, "Invalid label.");

  const { data, error } = await supabaseAdmin
    .from("remix_versions")
    .update({ label: cleaned })
    .eq("id", assertUuid(versionId, "version id"))
    .eq("project_id", pid)
    .select("id, label")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ProjectError(404, "Version not found.");
  return data;
}

/**
 * Deletes one version (the bin on the versions strip). Versions made from it stay (they lose
 * only the link to it); a copy saved to the Library stays; its file is cleared by the retention job.
 */
export async function deleteVersion(userId: string, projectId: string, versionId: string) {
  const pid = assertUuid(projectId, "project id");
  await assertProjectOwner(userId, pid);
  const { data, error } = await supabaseAdmin
    .from("remix_versions")
    .delete()
    .eq("id", assertUuid(versionId, "version id"))
    .eq("project_id", pid)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ProjectError(404, "Version not found.");
  return data;
}

/** The metadata file for one version (no paths, URLs, prompts or user ids). */
export async function getVersionMetadata(userId: string, projectId: string, versionId: string) {
  const pid = assertUuid(projectId, "project id");
  await assertProjectOwner(userId, pid);

  const { data: v, error } = await supabaseAdmin
    .from("remix_versions")
    .select(VERSION_COLUMNS)
    .eq("id", assertUuid(versionId, "version id"))
    .eq("project_id", pid)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!v || v.owner_id !== userId) throw new ProjectError(404, "Version not found.");

  const [bp, job, steps, refs, earlier] = await Promise.all([
    v.blueprint_id
      ? supabaseAdmin.from("remix_blueprints").select("blueprint").eq("id", v.blueprint_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    v.job_id
      ? supabaseAdmin
          .from("remix_jobs")
          .select("id, status, attempts, auto_retries_used, reserved_credits, charged_credits, created_at, finished_at")
          .eq("id", v.job_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    v.job_id
      ? supabaseAdmin
          .from("remix_job_steps")
          .select("kind, attempt, provider, model, output, status, started_at, finished_at")
          .eq("job_id", v.job_id)
          .order("started_at", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    supabaseAdmin
      .from("remix_references")
      .select("id, role, position, media_type, ownership, source_asset_id, duration_seconds, voice_consent, rights_confirmed_at")
      .eq("project_id", pid),
    supabaseAdmin
      .from("remix_versions")
      .select("id", { count: "exact", head: true })
      .eq("project_id", pid)
      .lte("created_at", v.created_at),
  ]);
  for (const r of [bp, job, steps, refs]) if (r.error) throw new Error(r.error.message);

  return buildVersionMetadata(
    {
      version: { ...v, number: earlier.count ?? null },
      blueprintId: v.blueprint_id,
      blueprint: (bp.data?.blueprint as Blueprint | undefined) ?? null,
      job: job.data,
      steps: steps.data ?? [],
      references: refs.data ?? [],
    },
    new Date().toISOString(),
  );
}
