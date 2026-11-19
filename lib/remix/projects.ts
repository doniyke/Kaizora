import { supabaseAdmin } from "@/lib/supabaseServer";
import { INSTRUCTION_MAX } from "@/lib/remix/blueprintRules";
import { handOffRequest } from "@/lib/remix/agentChatRules";
import { lipSyncFinding } from "@/lib/decisionLayerLipSyncRules";
import { DEFAULT_PROJECT_TITLE } from "@/lib/remix/versionLabel";
import { lookupRemixRights } from "@/lib/remix/rights";
import {
  MAX_REFERENCES_PER_PROJECT,
  checkOwnStoragePath,
  cleanDecisionLayerPricing,
  cleanText,
  isReferenceRole,
  roleFitsMedia,
  isSupportedReferenceMedia,
  mediaTypeFromMime,
  selectDecisionLayerReferences,
  type ReferenceMedia,
  type ReferenceRole,
  VIDEO_REFERENCE_MAX_BYTES,
  videoReferenceProblem,
  AUDIO_REFERENCE_MAX_BYTES,
  audioReferenceProblem,
  isVoiceConsent,
  type VoiceConsent,
} from "@/lib/remix/projectRules";
import { probeDurationSeconds } from "@/lib/remix/videoFrames";
import { expectMedia } from "@/lib/remix/fileSniff";
import { parseAudioDna, parseImageDna, parseVideoDna } from "@/lib/remix/dnaSchema";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { isDuplicateReference, pictureLimitProblem } from "@/lib/remix/elementLimitRules";

const UPLOAD_BUCKET = "remix-references";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ProjectError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function assertUuid(id: unknown, what: string): string {
  if (typeof id !== "string" || !UUID.test(id)) throw new ProjectError(400, `Invalid ${what}.`);
  return id;
}

/** The stored mime type of an object, or null when it does not exist. */
async function storedMime(bucket: string, path: string): Promise<string | null> {
  const slash = path.lastIndexOf("/");
  const folder = path.slice(0, slash);
  const file = path.slice(slash + 1);
  const { data, error } = await supabaseAdmin.storage
    .from(bucket)
    .list(folder, { search: file, limit: 5 });
  if (error) throw new Error(`Storage lookup failed: ${error.message}`);
  const match = (data || []).find((o) => o.name === file);
  if (!match) return null;
  const meta = match.metadata as { mimetype?: string } | null;
  return meta?.mimetype ?? null;
}

async function ownedProject(userId: string, projectId: string) {
  const { data, error } = await supabaseAdmin
    .from("remix_projects")
    .select("*")
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  // Same answer for "missing" and "someone else's": never confirm it exists.
  if (!data || data.owner_id !== userId) throw new ProjectError(404, "Project not found.");
  return data;
}

async function referenceCount(projectId: string): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from("remix_references")
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

type NewReference = {
  storage_bucket: string;
  storage_path: string;
  source_asset_id: string | null;
  media_type: "image" | "video" | "audio";
  ownership: "owned" | "licensed" | "external";
  rights_confirmed: boolean;
  /** Videos and audio only (measured on the server). */
  duration_seconds?: number;
  voice_consent?: VoiceConsent;
};

/** Size and length of a stored video; refuses videos the model can't use. */
/** Size and length of a stored video or audio file; refuses files the models can't use. */
async function mediaDuration(bucket: string, path: string, media: "video" | "audio"): Promise<number> {
  const maxBytes = media === "video" ? VIDEO_REFERENCE_MAX_BYTES : AUDIO_REFERENCE_MAX_BYTES;
  const { data, error } = await supabaseAdmin.storage.from(bucket).download(path);
  if (error || !data) throw new ProjectError(404, "File not found.");
  if (data.size > maxBytes) {
    throw new ProjectError(413, media === "video" ? "Video references must be 50MB or smaller." : "Audio references must be 20MB or smaller.");
  }
  const bytes = Buffer.from(await data.arrayBuffer());
  if (!expectMedia(bytes, media)) throw new ProjectError(415, `This file isn't a valid ${media} file.`);
  const seconds = await probeDurationSeconds(bytes).catch(() => null);
  const problem = media === "video" ? videoReferenceProblem(data.size, seconds) : audioReferenceProblem(data.size, seconds);
  if (problem) throw new ProjectError(422, problem);
  return Math.round(seconds! * 100) / 100;
}

/** A library asset as a reference: the caller must own it or hold remix rights. */
async function libraryReference(userId: string, assetId: string): Promise<NewReference> {
  const lookup = await lookupRemixRights(userId, assetId);
  if (!lookup.found) {
    throw new ProjectError(lookup.error ? 500 : 404, lookup.error ? "Could not verify remix rights." : "Asset not found.");
  }
  if (!lookup.rights.canRemix) {
    throw new ProjectError(
      403,
      "Your license does not include remix rights for this asset. A Commercial or Royalty-Free license is required.",
    );
  }
  const media = lookup.asset.content_type as ReferenceMedia | null;
  if (!isSupportedReferenceMedia(media)) {
    throw new ProjectError(415, "Only image, video and audio assets can be references.");
  }
  if (!lookup.asset.storage_path) throw new ProjectError(422, "This asset has no file to use.");

  return {
    storage_bucket: "assets",
    storage_path: lookup.asset.storage_path,
    source_asset_id: lookup.asset.id,
    media_type: media,
    ...(media !== "image" ? { duration_seconds: await mediaDuration("assets", lookup.asset.storage_path, media) } : {}),
    ownership: lookup.rights.isOwner ? "owned" : "licensed",
    rights_confirmed: true,
  };
}

const AGENCY_IMAGE_REFERENCE_MAX_BYTES = 20 * 1024 * 1024;

/**
 * A file from the caller's own agency library. It counts like an upload: the
 * library holds client and third-party material too, so the creator confirms
 * rights, and remixes of it are never listed (listingRules: external).
 */
async function agencyLibraryReference(userId: string, libraryAssetId: string, rightsConfirmed: unknown): Promise<NewReference> {
  if (rightsConfirmed !== true) {
    throw new ProjectError(422, "Please confirm you own or have the rights to use this file.");
  }
  const { data, error } = await supabaseAdmin
    .from("library_assets")
    .select("id, owner_id, storage_bucket, storage_path, modality, status, size_bytes")
    .eq("id", libraryAssetId)
    .eq("owner_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ProjectError(404, "Library file not found.");
  if (data.status !== "ready") throw new ProjectError(409, "This library file is still being processed. Try again when it is ready.");
  const media = data.modality as ReferenceMedia;
  if (!isSupportedReferenceMedia(media)) {
    throw new ProjectError(415, "Only image, video and audio library files can be references.");
  }
  if (media === "image" && Number(data.size_bytes) > AGENCY_IMAGE_REFERENCE_MAX_BYTES) {
    throw new ProjectError(413, "Image references must be 20MB or smaller.");
  }
  return {
    storage_bucket: data.storage_bucket,
    storage_path: data.storage_path,
    source_asset_id: null,
    media_type: media,
    ...(media !== "image" ? { duration_seconds: await mediaDuration(data.storage_bucket, data.storage_path, media) } : {}),
    ownership: "external",
    rights_confirmed: true,
  };
}

/** A file the user uploaded (or handed over), which they must confirm rights to. */
async function uploadedReference(
  userId: string,
  bucket: string,
  path: unknown,
  rightsConfirmed: unknown,
): Promise<NewReference> {
  const check = checkOwnStoragePath(path, userId);
  if (!check.ok) throw new ProjectError(403, check.reason);
  if (rightsConfirmed !== true) {
    throw new ProjectError(422, "Please confirm you own or have the rights to use this file.");
  }
  const mime = await storedMime(bucket, check.path);
  if (mime === null) throw new ProjectError(404, "Uploaded file not found.");
  const media = mediaTypeFromMime(mime);
  if (!isSupportedReferenceMedia(media)) {
    throw new ProjectError(415, "Only image, video and audio files can be references.");
  }
  return {
    storage_bucket: bucket,
    storage_path: check.path,
    source_asset_id: null,
    media_type: media,
    ...(media !== "image" ? { duration_seconds: await mediaDuration(bucket, check.path, media) } : {}),
    ownership: "external",
    rights_confirmed: true,
  };
}

async function insertReferences(
  userId: string,
  projectId: string,
  refs: NewReference[],
  roles: Array<ReferenceRole | undefined>,
  startPosition: number,
) {
  if (refs.length === 0) return [];
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from("remix_references")
    .insert(
      refs.map((r, i) => ({
        ...r,
        project_id: projectId,
        owner_id: userId,
        role: roles[i] ?? (r.media_type === "video" ? "motion" : r.media_type === "audio" ? (r.voice_consent ? "voice" : "music") : "other"),
        position: startPosition + i,
        rights_confirmed_at: r.ownership === "external" ? now : null,
      })),
    )
    .select("*");
  if (error) throw new Error(error.message);
  return data || [];
}

export type CreateProjectInput = {
  source?: unknown;
  sourceAssetId?: unknown;
  title?: unknown;
  rightsConfirmed?: unknown;
  decisionLayer?: {
    uploadedAssets?: unknown;
    firstPrompt?: unknown;
    remixPlan?: unknown;
    /** The Decision Layer's studio brief (decisionLayerRemixBrief.ts), sent as the request when it is one. */
    remakeBrief?: unknown;
    suggestedPrice?: unknown;
    evaluation?: unknown;
  } | null;
  /**
   * The agency client the project is for (set by agents with a client-limited
   * key; see lib/agency/clientScopeRules.ts). Already validated by the caller.
   */
  clientName?: string | null;
};

export async function createProject(userId: string, input: CreateProjectInput) {
  const source = input.source;
  if (source !== "library" && source !== "decision_layer" && source !== "upload") {
    throw new ProjectError(400, "Invalid project source.");
  }

  let firstRefs: NewReference[] = [];
  let sourceAssetId: string | null = null;
  let title = cleanText(input.title, 200);
  let initialInstruction: string | null = null;
  let initialPlan: string | null = null;
  let dlPricing: ReturnType<typeof cleanDecisionLayerPricing> = null;
  let skipped: Array<{ name: string | null; reason: string }> = [];

  if (source === "library") {
    sourceAssetId = assertUuid(input.sourceAssetId, "asset id");
    firstRefs = [await libraryReference(userId, sourceAssetId)];
    if (!title) {
      const { data } = await supabaseAdmin.from("assets").select("title").eq("id", sourceAssetId).maybeSingle();
      title = cleanText(data?.title, 200);
    }
  }

  if (source === "decision_layer") {
    const dl = input.decisionLayer || {};
    const picked = selectDecisionLayerReferences(dl.uploadedAssets, userId);
    skipped = picked.skipped;
    if (picked.accepted.length === 0) {
      // Say why (no files arrived, or which were refused), not a dead end.
      const why = picked.skipped.length ? ` ${picked.skipped.map((s) => `${s.name ?? "A file"}: ${s.reason}`).join(" ")}` : " No files came with it: open the Decision Layer and send them again, or add them in the studio.";
      throw new ProjectError(422, `None of the Decision Layer files reached the studio.${why}`.slice(0, 600));
    }
    firstRefs = await Promise.all(
      picked.accepted.map((a) => uploadedReference(userId, a.bucket, a.path, input.rightsConfirmed)),
    );
    initialPlan = cleanText(dl.remixPlan, 8000);
    // The detailed repair, loaded: the agent is sent this when the project opens (handOffRequest).
    initialInstruction = handOffRequest(initialPlan, cleanText(dl.firstPrompt, 2000), cleanText(dl.remakeBrief, INSTRUCTION_MAX), lipSyncFinding(dl.evaluation));
    dlPricing = cleanDecisionLayerPricing(dl.suggestedPrice, dl.evaluation);
    title = title || "Decision Layer remix";
  }

  const { data: project, error } = await supabaseAdmin
    .from("remix_projects")
    .insert({
      owner_id: userId,
      title: title || DEFAULT_PROJECT_TITLE,
      source,
      source_asset_id: sourceAssetId,
      initial_instruction: initialInstruction,
      initial_plan: initialPlan,
      // Only sent when set, so projects still save before 20261114 is run.
      ...(input.clientName ? { client_name: input.clientName } : {}),
    })
    .select("*")
    .single();
  if (error || !project) throw new Error(error?.message || "Project insert failed");

  // Kept apart from the insert so a database without the column (20261105
  // not run yet) still creates the project; the price is then just not kept.
  if (dlPricing) {
    const { error: pricingError } = await supabaseAdmin.from("remix_projects").update({ decision_layer_pricing: dlPricing }).eq("id", project.id);
    if (pricingError) console.warn("[remix/projects] Decision Layer price not stored (run 20261105_remix_dl_pricing.sql)", pricingError.message);
    else project.decision_layer_pricing = dlPricing;
  }

  try {
    const roles = firstRefs.map(() => undefined);
    const references = await insertReferences(userId, project.id, firstRefs, roles, 0);
    return { project, references, skipped };
  } catch (err) {
    // Never leave a project without the references it was created from.
    await supabaseAdmin.from("remix_projects").delete().eq("id", project.id);
    throw err;
  }
}

/**
 * The creator's newest project that is still empty (no elements, nothing made).
 * The navbar now opens the studio directly (Charles 2026-11-11), so opening it
 * again returns to this one instead of piling up empty drafts.
 */
export async function latestBlankProject(userId: string) {
  const { data: rows, error } = await supabaseAdmin
    .from("remix_projects")
    .select("*")
    .eq("owner_id", userId)
    .eq("source", "upload")
    .eq("title", DEFAULT_PROJECT_TITLE)
    .order("created_at", { ascending: false })
    .limit(3);
  if (error) return null;
  for (const project of rows || []) {
    const [refs, jobs, versions] = await Promise.all(
      ["remix_references", "remix_jobs", "remix_versions"].map((table) =>
        supabaseAdmin.from(table).select("id", { count: "exact", head: true }).eq("project_id", project.id),
      ),
    );
    if (refs.error || jobs.error || versions.error) continue;
    if (!refs.count && !jobs.count && !versions.count) return project;
  }
  return null;
}

/** The creator names their project (shown in the studio header and the Projects list). */
export async function renameProject(userId: string, projectId: string, rawTitle: unknown) {
  const project = await ownedProject(userId, assertUuid(projectId, "project id"));
  const title = cleanText(rawTitle, 200);
  if (!title) throw new ProjectError(400, "Give the project a name.");
  if (title === project.title) return project;
  const { data, error } = await supabaseAdmin
    .from("remix_projects")
    .update({ title, updated_at: new Date().toISOString() })
    .eq("id", project.id)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * The project and its elements only, read at the same time (no preview links, no job):
 * what Enhance needs, in one round trip instead of several (Charles 2026-11-13:
 * "Prompt Enhance should only take a few seconds").
 */
export async function loadProjectElements(userId: string, projectId: string) {
  const id = assertUuid(projectId, "project id");
  const [project, refs] = await Promise.all([
    ownedProject(userId, id),
    supabaseAdmin.from("remix_references").select("*").eq("project_id", id).order("position", { ascending: true }),
  ]);
  if (refs.error) throw new Error(refs.error.message);
  return { project, references: refs.data ?? [] };
}

export async function loadProject(userId: string, projectId: string) {
  const project = await ownedProject(userId, assertUuid(projectId, "project id"));
  const { data: refs, error } = await supabaseAdmin
    .from("remix_references")
    .select("*")
    .eq("project_id", project.id)
    .order("position", { ascending: true });
  if (error) throw new Error(error.message);

  const references = await Promise.all(
    (refs || []).map(async (r) => ({
      ...r,
      preview_url: await storageFileUrl(r.storage_bucket, r.storage_path),
    })),
  );

  // A job still in progress, so reopening the project shows its live status.
  const { data: activeJob } = await supabaseAdmin
    .from("remix_jobs")
    .select("id, status, status_detail, reserved_credits, charged_credits, auto_retries_used, error, created_at")
    .eq("project_id", project.id)
    .in("status", ["queued", "running", "checking", "correcting"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return { project, references, activeJob: activeJob ?? null };
}

export async function addReference(
  userId: string,
  projectId: string,
  input: {
    assetId?: unknown;
    /** A file from the caller's agency library (library_assets). */
    libraryAssetId?: unknown;
    storagePath?: unknown;
    rightsConfirmed?: unknown;
    role?: unknown;
    voiceConsent?: unknown;
  },
  /** A character or outfit sheet takes the place of its angle pictures, so it never counts against the picture limit. */
  options: { sheet?: boolean } = {},
) {
  const project = await ownedProject(userId, assertUuid(projectId, "project id"));
  const count = await referenceCount(project.id);
  if (count >= MAX_REFERENCES_PER_PROJECT) {
    throw new ProjectError(422, `A project can have at most ${MAX_REFERENCES_PER_PROJECT} references.`);
  }
  if (input.role !== undefined && !isReferenceRole(input.role)) {
    throw new ProjectError(400, "Invalid reference role.");
  }

  const ref =
    input.assetId !== undefined
      ? await libraryReference(userId, assertUuid(input.assetId, "asset id"))
      : input.libraryAssetId !== undefined
        ? await agencyLibraryReference(userId, assertUuid(input.libraryAssetId, "library file id"), input.rightsConfirmed)
        : await uploadedReference(userId, UPLOAD_BUCKET, input.storagePath, input.rightsConfirmed);

  // The role must fit the media first (an image can't be a voice, whatever the consent).
  if (input.role !== undefined && !roleFitsMedia(input.role as string, ref.media_type)) {
    throw new ProjectError(422, `"${input.role}" can't be the role of a${ref.media_type === "image" ? "n" : ""} ${ref.media_type} reference.`);
  }
  // A voice recording needs the uploader to confirm whose voice it is.
  if (input.voiceConsent !== undefined) {
    if (!isVoiceConsent(input.voiceConsent)) throw new ProjectError(400, "Invalid voice consent.");
    if (ref.media_type !== "audio") throw new ProjectError(400, "Voice consent only applies to audio.");
    ref.voice_consent = input.voiceConsent;
  }
  if (input.role === "voice" && !ref.voice_consent) {
    throw new ProjectError(422, "Confirm you are the speaker, or have their written consent, to use a voice.");
  }

  // The same file twice, or more pictures than a video can use: refused here, not at generation time.
  const { data: existing, error: existingError } = await supabaseAdmin
    .from("remix_references")
    .select("id, role, position, media_type, dna, source_asset_id, storage_bucket, storage_path")
    .eq("project_id", project.id);
  if (existingError) throw new Error(existingError.message);
  if (isDuplicateReference(existing ?? [], ref)) throw new ProjectError(409, "This file is already in the project.");
  if (ref.media_type === "image" && !options.sheet) {
    const problem = pictureLimitProblem(existing ?? [], [{ id: "new", role: String(input.role ?? "other"), position: count, media_type: "image", dna: null }]);
    if (problem) throw new ProjectError(422, problem);
  }

  const [inserted] = await insertReferences(
    userId,
    project.id,
    [ref],
    [input.role as ReferenceRole | undefined],
    count,
  );
  await supabaseAdmin.from("remix_projects").update({ updated_at: new Date().toISOString() }).eq("id", project.id);
  return inserted;
}

export async function updateReference(
  userId: string,
  projectId: string,
  referenceId: string,
  input: { role?: unknown; position?: unknown; dna?: unknown; voiceConsent?: unknown },
) {
  const project = await ownedProject(userId, assertUuid(projectId, "project id"));
  const patch: Record<string, unknown> = {};
  if (input.voiceConsent !== undefined) {
    if (!isVoiceConsent(input.voiceConsent)) throw new ProjectError(400, "Invalid voice consent.");
    // As when adding a reference: consent is about a voice, so audio only.
    const { data: target } = await supabaseAdmin
      .from("remix_references")
      .select("media_type")
      .eq("id", assertUuid(referenceId, "reference id"))
      .eq("project_id", project.id)
      .maybeSingle();
    if (!target) throw new ProjectError(404, "Reference not found.");
    if (target.media_type !== "audio") throw new ProjectError(400, "Voice consent only applies to audio.");
    patch.voice_consent = input.voiceConsent;
  }
  if (input.role === "voice" && !patch.voice_consent) {
    const { data: existing } = await supabaseAdmin
      .from("remix_references")
      .select("voice_consent, media_type")
      .eq("id", assertUuid(referenceId, "reference id"))
      .eq("project_id", project.id)
      .maybeSingle();
    if (existing?.media_type !== "audio") throw new ProjectError(400, "Only audio can be a voice reference.");
    if (!existing?.voice_consent) {
      throw new ProjectError(422, "Confirm you are the speaker, or have their written consent, to use a voice.");
    }
  }
  if (input.dna !== undefined) {
    // Creator corrections are validated exactly like model output.
    const { data: current } = await supabaseAdmin
      .from("remix_references")
      .select("media_type, dna")
      .eq("id", assertUuid(referenceId, "reference id"))
      .eq("project_id", project.id)
      .maybeSingle();
    const parsed = current?.media_type === "audio"
      ? parseAudioDna(input.dna)
      : current?.media_type === "video"
        ? parseVideoDna(input.dna)
        : parseImageDna(input.dna);
    if (!parsed.ok) throw new ProjectError(400, parsed.error);
    // Measured tempo/key and the video analysis basis come from the server, never the edit.
    const stored = (current?.dna ?? {}) as { measured?: unknown; analysis_basis?: unknown };
    const { measured: _m, analysis_basis: _b, ...edited } = parsed.dna as Record<string, unknown>;
    void _m;
    void _b;
    patch.dna = {
      ...edited,
      ...(stored.measured !== undefined ? { measured: stored.measured } : {}),
      ...(stored.analysis_basis !== undefined ? { analysis_basis: stored.analysis_basis } : {}),
      edited_by_creator: true,
    };
    patch.dna_status = "ready";
    patch.dna_error = null;
  }
  if (input.role !== undefined) {
    if (!isReferenceRole(input.role)) throw new ProjectError(400, "Invalid reference role.");
    const { data: current } = await supabaseAdmin
      .from("remix_references")
      .select("media_type")
      .eq("id", assertUuid(referenceId, "reference id"))
      .eq("project_id", project.id)
      .maybeSingle();
    if (!current) throw new ProjectError(404, "Reference not found.");
    if (!roleFitsMedia(input.role, current.media_type)) {
      throw new ProjectError(422, `"${input.role}" can't be the role of a${current.media_type === "image" ? "n" : ""} ${current.media_type} reference.`);
    }
    patch.role = input.role;
  }
  if (input.position !== undefined) {
    if (!Number.isInteger(input.position) || (input.position as number) < 0 || (input.position as number) >= MAX_REFERENCES_PER_PROJECT) {
      throw new ProjectError(400, "Invalid position.");
    }
    patch.position = input.position;
  }
  if (Object.keys(patch).length === 0) throw new ProjectError(400, "Nothing to update.");

  const { data, error } = await supabaseAdmin
    .from("remix_references")
    .update(patch)
    .eq("id", assertUuid(referenceId, "reference id"))
    .eq("project_id", project.id)
    .select("*")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ProjectError(404, "Reference not found.");
  return data;
}

export async function deleteReference(userId: string, projectId: string, referenceId: string) {
  const project = await ownedProject(userId, assertUuid(projectId, "project id"));
  const { data, error } = await supabaseAdmin
    .from("remix_references")
    .delete()
    .eq("id", assertUuid(referenceId, "reference id"))
    .eq("project_id", project.id)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ProjectError(404, "Reference not found.");
}

/**
 * Puts a project's references in the creator's order (§5: the first of each
 * role leads, so order is how the creator chooses priority). `order` must
 * list every reference of the project exactly once; positions become 0..n-1.
 */
export async function reorderReferences(userId: string, projectId: string, order: unknown) {
  const project = await ownedProject(userId, assertUuid(projectId, "project id"));
  if (!Array.isArray(order) || order.length > MAX_REFERENCES_PER_PROJECT) throw new ProjectError(400, "Give the references in their new order.");
  const ids = order.map((id) => assertUuid(id, "reference id"));
  const { data: refs, error } = await supabaseAdmin.from("remix_references").select("id").eq("project_id", project.id);
  if (error) throw new Error(error.message);
  const current = new Set((refs || []).map((r) => r.id as string));
  if (ids.length !== current.size || new Set(ids).size !== ids.length || ids.some((id) => !current.has(id))) {
    throw new ProjectError(409, "The references changed. Reload and try again.");
  }
  for (const [position, id] of ids.entries()) {
    const { error: updateError } = await supabaseAdmin
      .from("remix_references")
      .update({ position })
      .eq("id", id)
      .eq("project_id", project.id);
    if (updateError) throw new Error(updateError.message);
  }
  await supabaseAdmin.from("remix_projects").update({ updated_at: new Date().toISOString() }).eq("id", project.id);
}

/** Maps an error from this module to an API response body + status. */
export function projectErrorResponse(error: unknown): { body: { success: false; error: string }; status: number } {
  if (error instanceof ProjectError) {
    return { body: { success: false, error: error.message }, status: error.status };
  }
  console.error("[remix/projects] failed", {
    message: error instanceof Error ? error.message : String(error),
  });
  return { body: { success: false, error: "Something went wrong. Please try again." }, status: 500 };
}

/**
 * A remix project for a marketplace production (Charles v1.0 §19): the approved
 * brief becomes the starting instruction and the brand's files become
 * references, so the creator never copies the brief by hand. Called by the
 * marketplace layer after it has checked the caller is the selected creator.
 */
export async function createMarketplaceRemixProject(
  creatorId: string,
  input: {
    mpProjectId: string;
    title: string;
    instruction: string;
    plan: string;
    files: Array<{ storage_bucket: string; storage_path: string; media_type: string | null; kind: string }>;
  },
) {
  const refs: NewReference[] = [];
  const skipped: Array<{ name: string | null; reason: string }> = [];
  for (const f of input.files.slice(0, MAX_REFERENCES_PER_PROJECT)) {
    const media = f.media_type as "image" | "video" | "audio" | null;
    if (!isSupportedReferenceMedia(media)) {
      skipped.push({ name: f.storage_path.split("/").pop() ?? null, reason: "Not an image, video or audio file." });
      continue;
    }
    try {
      refs.push({
        storage_bucket: f.storage_bucket,
        storage_path: f.storage_path,
        source_asset_id: null,
        media_type: media,
        // Supplied by the brand for this commission; the brand confirmed rights on upload.
        ownership: "external",
        rights_confirmed: true,
        ...(media !== "image" ? { duration_seconds: await mediaDuration(f.storage_bucket, f.storage_path, media) } : {}),
      });
    } catch (error) {
      skipped.push({ name: f.storage_path.split("/").pop() ?? null, reason: error instanceof ProjectError ? error.message : "Could not be read." });
    }
  }

  const { data: project, error } = await supabaseAdmin
    .from("remix_projects")
    .insert({
      owner_id: creatorId,
      title: input.title.slice(0, 200) || "Marketplace production",
      source: "marketplace",
      mp_project_id: input.mpProjectId,
      initial_instruction: input.instruction.slice(0, INSTRUCTION_MAX),
      initial_plan: input.plan.slice(0, 8000),
    })
    .select("*")
    .single();
  if (error || !project) throw new Error(error?.message || "Project insert failed");
  try {
    const roles: Array<ReferenceRole | undefined> = input.files
      .filter((f) => refs.some((r) => r.storage_path === f.storage_path))
      .map((f) => (f.kind === "product" || f.kind === "logo" ? "product" : undefined));
    const references = await insertReferences(creatorId, project.id, refs, roles, 0);
    return { project, references, skipped };
  } catch (err) {
    await supabaseAdmin.from("remix_projects").delete().eq("id", project.id);
    throw err;
  }
}

/**
 * The owner's projects, newest first, with any job still in progress (for
 * agents; §22 M-C). With `clients`, only projects for those clients (a
 * client-limited API key); projects without a client are then left out.
 */
export async function listProjects(userId: string, limit = 20, clients?: readonly string[]) {
  let query = supabaseAdmin
    .from("remix_projects")
    .select(clients ? "id, title, source, client_name, created_at, updated_at" : "id, title, source, created_at, updated_at")
    .eq("owner_id", userId);
  if (clients) query = query.in("client_name", [...clients]);
  const { data: projects, error } = await query
    .order("updated_at", { ascending: false })
    .limit(Math.min(Math.max(1, Math.floor(limit)), 50))
    .returns<Array<{ id: string; title: string; source: string; client_name?: string | null; created_at: string; updated_at: string }>>();
  if (error) throw new Error(error.message);
  const ids = (projects ?? []).map((p) => p.id);
  if (ids.length === 0) return [];
  const { data: active } = await supabaseAdmin
    .from("remix_jobs")
    .select("id, project_id, status")
    .in("project_id", ids)
    .in("status", ["queued", "running", "checking", "correcting"]);
  const byProject = new Map((active ?? []).map((j) => [j.project_id, j]));
  return (projects ?? []).map((p) => ({
    ...p,
    active_job: byProject.has(p.id) ? { id: byProject.get(p.id)!.id, status: byProject.get(p.id)!.status } : null,
  }));
}
