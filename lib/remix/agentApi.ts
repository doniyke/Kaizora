// Shared service contract for external agents (MCP now, CLI later; see
// docs/remix-mcp-contract.md). A thin adapter: it validates arguments, calls
// the SAME Remix services the web studio uses as the authenticated owner, and
// returns only safe fields. No business logic lives here.

import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getBalance } from "@/lib/credits";
import { createBlueprint } from "@/lib/remix/blueprints";
import { createJob, getJob } from "@/lib/remix/jobs";
import { addReference, createProject, deleteReference, listProjects, loadProject, ProjectError, reorderReferences, updateReference } from "@/lib/remix/projects";
import { createStills, createVariant, listStills, listVariants } from "@/lib/remix/variants";
import { saveVersionToLibrary } from "@/lib/remix/saveVersion";
import { analyzeReference } from "@/lib/remix/dna";
import { analyzeSoon } from "@/lib/remix/autoAnalysis";
import { createStems, listStems } from "@/lib/remix/stems";
import { createUpscale, listUpscales } from "@/lib/remix/upscale";
import { upscaleFileName, type UpscaleOptions } from "@/lib/remix/upscaleRules";
import { addSubjectAngles, addSubjectToProject, createSubject, deleteSubject, listSubjects } from "@/lib/remix/savedSubjects";
import { createCaptions, listCaptions } from "@/lib/remix/captions";
import { createVoiceClean, getVoiceClean } from "@/lib/remix/voiceCleanup";
import { createLipSync, getLipSync } from "@/lib/remix/lipSync";
import { createSfx, getSfx } from "@/lib/remix/sfx";
import { createDub, listDubs } from "@/lib/remix/dubbing";
import { createNarration, narrationInfo } from "@/lib/remix/narration";
import { USAGE_RIGHTS_FLAGS } from "@/lib/agency/classification";
import { UNLIMITED, projectClientFor, type ClientScope } from "@/lib/agency/clientScopeRules";
import { getVersion, getVersionMetadata, listVersions, updateVersionLabel } from "@/lib/remix/versions";
import {
  AGENT_UPLOAD_TYPES,
  addCastInput,
  castAnglesInput,
  deleteCastInput,
  renameVersionInput,
  updateReferenceInput,
  captionsInput,
  dubInput,
  narrationInput,
  sfxInput,
  voiceCleanInput,
  lipSyncInput,
  addReferenceInput,
  agentUploadPath,
  analyzeReferenceInput,
  checkConfirmation,
  confirmJobInput,
  createProjectInput,
  describeRightsFlags,
  mergeRevision,
  referenceUploadInput,
  revisionInput,
  removeReferenceInput,
  reorderInput,
  saveToCastInput,
  variantInput,
  stemsInput,
  upscaleInput,
  upscaleOptionsFrom,
  unknownRevisionFields,
  uploadSizeProblem,
  jobInput,
  listProjectsInput,
  projectInput,
  shapeJob,
  shapeProject,
  shapeReference,
  shapeResult,
  versionInput,
} from "@/lib/remix/agentApiRules";

const issue = (e: { issues: Array<{ path: PropertyKey[]; message: string }> }) =>
  `${e.issues[0]?.path.join(".") || "input"}: ${e.issues[0]?.message || "invalid"}`;

function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } } }, raw: unknown): T {
  const r = schema.safeParse(raw ?? {});
  if (!r.success) throw new ProjectError(400, issue(r.error));
  return r.data;
}

// ── Read ────────────────────────────────────────────────────────────────────
export async function agentListProjects(ownerId: string, raw: unknown, scope: ClientScope = UNLIMITED) {
  const { limit } = parse(listProjectsInput, raw);
  return { projects: await listProjects(ownerId, limit, scope.limited ? scope.clients : undefined) };
}

export async function agentGetProject(ownerId: string, raw: unknown) {
  const { project_id } = parse(projectInput, raw);
  const { project, references, activeJob } = await loadProject(ownerId, project_id);
  return {
    project: shapeProject(project),
    references: references.map((r) => shapeReference(r)),
    active_job: activeJob ? shapeJob({ ...activeJob, project_id }, null) : null,
  };
}

export async function agentGetStatus(ownerId: string, raw: unknown) {
  const { job_id } = parse(jobInput, raw);
  const { job, version } = await getJob(ownerId, job_id);
  return shapeJob(job, version?.id ?? null);
}

export async function agentListVersions(ownerId: string, raw: unknown) {
  const { project_id } = parse(projectInput, raw);
  return listVersions(ownerId, project_id);
}

export async function agentGetResult(ownerId: string, raw: unknown) {
  const { project_id, version_id } = parse(versionInput, raw);
  const [detail, metadata] = await Promise.all([
    getVersion(ownerId, project_id, version_id),
    getVersionMetadata(ownerId, project_id, version_id),
  ]);
  return { ...shapeResult(detail), metadata };
}

export async function agentCreditStatus(ownerId: string) {
  const balance = await getBalance(ownerId);
  return { credits_available: Number.isFinite(balance) ? balance : null, unlimited: !Number.isFinite(balance) };
}

// ── Option A: estimate (free) → explicit confirm (reserves credits) ─────────
export async function agentEstimateJob(ownerId: string, raw: unknown) {
  const { project_id, plan } = (raw ?? {}) as { project_id?: unknown; plan?: unknown };
  const { project_id: pid } = parse(projectInput, { project_id });
  return estimatePlan(ownerId, pid, plan ?? {}, null);
}

async function estimatePlan(ownerId: string, pid: string, plan: unknown, parentVersionId: string | null) {
  const result = await createBlueprint(ownerId, pid, plan);
  if (!result.ok) {
    return { ok: false as const, conflicts: result.conflicts, next_action: "Resolve the blocking conflicts, then estimate again." };
  }
  const stored = result.blueprint as { id: string; estimated_credits: number; blueprint: { limitations?: unknown[]; workflow?: string; conflicts?: Array<{ severity: string; message: string }> } };
  return {
    ok: true as const,
    plan_id: stored.id,
    workflow: stored.blueprint.workflow ?? null,
    estimated_max_credits: stored.estimated_credits,
    estimate: result.estimate,
    warnings: (stored.blueprint.conflicts ?? []).filter((c) => c.severity === "warning").map((c) => c.message),
    limitations: stored.blueprint.limitations ?? [],
    ...(parentVersionId ? { parent_version_id: parentVersionId } : {}),
    next_action: `Nothing has been charged. Ask the user to approve reserving up to ${stored.estimated_credits} credits, then call confirm_remix_job with expected_max_credits: ${stored.estimated_credits}${
      parentVersionId ? ` and parent_version_id: ${parentVersionId}` : ""
    }.`,
  };
}

// ── Building a project (remix:write; free) ──────────────────────────────────
export async function agentCreateProject(ownerId: string, raw: unknown, scope: ClientScope = UNLIMITED) {
  const { title, client } = parse(createProjectInput, raw);
  const forClient = projectClientFor(scope, client);
  if (!forClient.ok) throw new ProjectError(403, forClient.error);
  const { project } = await createProject(ownerId, { source: "upload", title, clientName: forClient.client });
  return {
    project: shapeProject(project),
    next_action: "Add references with add_remix_reference (an asset_id, or a file via create_reference_upload).",
  };
}

async function assertOwnProject(ownerId: string, projectId: string) {
  const { data, error } = await supabaseAdmin.from("remix_projects").select("id, owner_id").eq("id", projectId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.owner_id !== ownerId) throw new ProjectError(404, "Project not found.");
}

const UPLOAD_BUCKET = "remix-references";

/** A one-time upload link into the caller's own folder (the file is checked when added). */
export async function agentCreateReferenceUpload(ownerId: string, raw: unknown) {
  const { project_id, content_type } = parse(referenceUploadInput, raw);
  await assertOwnProject(ownerId, project_id);
  const path = agentUploadPath(ownerId, content_type, randomUUID());
  const { data, error } = await supabaseAdmin.storage.from(UPLOAD_BUCKET).createSignedUploadUrl(path);
  if (error || !data?.signedUrl) throw new Error(`Upload link failed: ${error?.message ?? "no link"}`);
  const media = AGENT_UPLOAD_TYPES[content_type].media;
  return {
    upload_url: data.signedUrl,
    method: "PUT",
    headers: { "Content-Type": content_type },
    upload_path: path,
    max_bytes: { image: 20, video: 50, audio: 20 }[media] * 1024 * 1024,
    next_action: `PUT the file bytes to upload_url (one use, expires in about 2 hours), then call add_remix_reference with upload_path and rights_confirmed: true.`,
  };
}

/** Size and type of an uploaded file, from storage's own records. */
async function uploadedFileInfo(path: string): Promise<{ size: number; mime: string } | null> {
  const slash = path.lastIndexOf("/");
  const { data } = await supabaseAdmin.storage.from(UPLOAD_BUCKET).list(path.slice(0, slash), { search: path.slice(slash + 1), limit: 5 });
  const file = (data || []).find((f) => f.name === path.slice(slash + 1));
  const meta = file?.metadata as { size?: number; mimetype?: string } | undefined;
  return meta ? { size: Number(meta.size ?? 0), mime: String(meta.mimetype ?? "") } : null;
}

/** Adds an asset or an uploaded file, with the web studio's own rights and consent checks. */
export async function agentAddReference(ownerId: string, raw: unknown) {
  const input = parse(addReferenceInput, raw);
  if (input.upload_path) {
    // Only the caller's own folder, before anything is looked up or removed.
    if (!input.upload_path.startsWith(`${ownerId}/`) || input.upload_path.includes("..")) {
      throw new ProjectError(403, "That upload_path is not yours. Use the one create_reference_upload returned.");
    }
    const info = await uploadedFileInfo(input.upload_path);
    if (!info) throw new ProjectError(404, "Nothing was uploaded to that upload_path yet.");
    const media = info.mime.split("/")[0];
    const problem = uploadSizeProblem(media, info.size);
    if (problem) {
      await supabaseAdmin.storage.from(UPLOAD_BUCKET).remove([input.upload_path]);
      throw new ProjectError(413, problem);
    }
  }
  const reference = await addReference(ownerId, input.project_id, {
    ...(input.asset_id
      ? { assetId: input.asset_id }
      : input.library_asset_id
        ? { libraryAssetId: input.library_asset_id, rightsConfirmed: input.rights_confirmed }
        : { storagePath: input.upload_path, rightsConfirmed: input.rights_confirmed }),
    ...(input.role !== undefined ? { role: input.role } : {}),
    ...(input.voice_consent !== undefined ? { voiceConsent: input.voice_consent } : {}),
  });
  analyzeSoon(ownerId, input.project_id, [(reference as { id?: string } | null)?.id]);
  // A library file brings its own usage-rights warnings; the agent should show them.
  let rightsWarnings: string[] = [];
  if (input.library_asset_id) {
    const { data } = await supabaseAdmin
      .from("library_assets")
      .select("usage_rights_flags")
      .eq("id", input.library_asset_id)
      .eq("owner_id", ownerId)
      .maybeSingle();
    rightsWarnings = describeRightsFlags(data?.usage_rights_flags, USAGE_RIGHTS_FLAGS);
  }
  return {
    reference: shapeReference(reference as Record<string, unknown>),
    ...(input.library_asset_id ? { rights_warnings: rightsWarnings } : {}),
    next_action: rightsWarnings.length
      ? "The library flagged usage-rights concerns for this file (rights_warnings). Show them to the user before using it."
      : "Optionally call analyze_remix_reference (free) so the plan knows what is in it, then estimate_remix_job.",
  };
}

export async function agentAnalyzeReference(ownerId: string, raw: unknown) {
  const { project_id, reference_id } = parse(analyzeReferenceInput, raw);
  const reference = await analyzeReference(ownerId, project_id, reference_id);
  return { reference: shapeReference((reference ?? {}) as Record<string, unknown>) };
}

/** A revision of a finished version: its plan with the agent's changes, estimated (not started). */
export async function agentRequestRevision(ownerId: string, raw: unknown) {
  const { project_id, version_id, changes } = parse(revisionInput, raw);
  const unknown = unknownRevisionFields(changes);
  if (unknown.length) throw new ProjectError(400, `These can't be changed in a revision: ${unknown.join(", ")}.`);
  const { refineInput } = await getVersion(ownerId, project_id, version_id);
  if (!refineInput) throw new ProjectError(422, "This version has no plan to revise. Use estimate_remix_job instead.");
  return estimatePlan(ownerId, project_id, mergeRevision(refineInput as Record<string, unknown>, changes), version_id);
}

export async function agentConfirmJob(ownerId: string, raw: unknown) {
  const input = parse(confirmJobInput, raw);
  const { data: plan, error } = await supabaseAdmin
    .from("remix_blueprints")
    .select("id, project_id, owner_id, estimated_credits")
    .eq("id", input.plan_id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!plan || plan.owner_id !== ownerId || plan.project_id !== input.project_id) {
    throw new ProjectError(404, "Plan not found.");
  }
  const check = checkConfirmation(plan.estimated_credits, input.expected_max_credits);
  if (!check.ok) throw new ProjectError(409, check.reason);

  // Same path as the web studio: idempotent, atomic reservation, rights re-checked.
  const { job, created } = await createJob(ownerId, input.project_id, {
    blueprintId: plan.id,
    idempotencyKey: input.idempotency_key,
    parentVersionId: input.parent_version_id,
  });
  return { ...shapeJob(job as Record<string, unknown>, null), accepted: true, newly_created: created };
}

// ── Paid extras (estimate → confirm, like jobs) ─────────────────────────────
/** Splits an audio result or reference into stems: without confirm it only returns the price. */
export async function agentStems(ownerId: string, raw: unknown) {
  const input = parse(stemsInput, raw);
  const target = input.version_id
    ? { kind: "version" as const, projectId: input.project_id, id: input.version_id }
    : { kind: "reference" as const, projectId: input.project_id, id: input.reference_id! };
  const { stems, credits } = await listStems(ownerId, target);
  if (stems.length) return { already_split: true, charged: 0, stems };
  if (!input.confirm) {
    return {
      estimated_credits: credits,
      next_action: `Nothing has been charged. Ask the user to approve ${credits} credits, then call split_remix_stems again with confirm: true and expected_credits: ${credits}.`,
    };
  }
  const check = checkConfirmation(credits, input.expected_credits!);
  if (!check.ok) throw new ProjectError(409, check.reason.replace("estimate_remix_job", "split_remix_stems"));
  return createStems(ownerId, target, input.mode);
}

/** Upscales an image or video result: without confirm it only returns the price. */
export async function agentUpscale(ownerId: string, raw: unknown) {
  const input = parse(upscaleInput, raw);
  const options = upscaleOptionsFrom(input);
  const listed = await listUpscales(ownerId, input.project_id, input.version_id);
  if (listed.mediaType !== options.kind) throw new ProjectError(422, `This result is ${listed.mediaType === "image" ? "an image: use factor" : "a video: use level and target"}.`);
  const existing = listed.upscales.find((u) => u.file === upscaleFileName(options as UpscaleOptions));
  if (existing) return { already_made: true, charged: 0, upscale: existing };
  const credits = options.kind === "image" ? listed.prices.image : options.level === "premium" ? listed.prices.premium : listed.prices.standard;
  if (credits === undefined) throw new ProjectError(422, "This option isn't available for this result.");
  if (!input.confirm) {
    return {
      estimated_credits: credits,
      note: listed.note,
      next_action: `Nothing has been charged. Ask the user to approve ${credits} credits, then call upscale_remix_result again with the same options, confirm: true and expected_credits: ${credits}.`,
    };
  }
  const check = checkConfirmation(credits, input.expected_credits!);
  if (!check.ok) throw new ProjectError(409, check.reason.replace("estimate_remix_job", "upscale_remix_result"));
  return createUpscale(ownerId, input.project_id, input.version_id, options);
}

/** The price, or (with confirm) the exact price repeated: the same Option A rule as jobs. */
function priceFirst(tool: string, credits: number, input: { confirm?: true; expected_credits?: number }, note?: string) {
  if (!input.confirm) {
    return {
      estimated_credits: credits,
      ...(note ? { note } : {}),
      next_action: `Nothing has been charged. Ask the user to approve ${credits} credits, then call ${tool} again with the same options, confirm: true and expected_credits: ${credits}.`,
    };
  }
  const check = checkConfirmation(credits, input.expected_credits!);
  if (!check.ok) throw new ProjectError(409, check.reason.replace("estimate_remix_job", tool));
  return null;
}

const targetOf = (input: { project_id: string; version_id?: string; reference_id?: string }) =>
  input.version_id
    ? { kind: "version" as const, projectId: input.project_id, id: input.version_id }
    : { kind: "reference" as const, projectId: input.project_id, id: input.reference_id! };

/** Captions for a video result (SRT, VTT, optionally a burned-in copy). Making them again replaces them. */
export async function agentCaptions(ownerId: string, raw: unknown) {
  const input = parse(captionsInput, raw);
  const { credits, note } = await listCaptions(ownerId, input.project_id, input.version_id);
  const estimate = priceFirst("caption_remix_video", credits, input, note);
  if (estimate) return estimate;
  return createCaptions(ownerId, input.project_id, input.version_id, { language: input.language, burn: input.burn });
}

/** Voice cleanup of an audio result or reference. Made once; asking again is free. */
export async function agentVoiceClean(ownerId: string, raw: unknown) {
  const input = parse(voiceCleanInput, raw);
  const target = targetOf(input);
  const { url, credits, note } = await getVoiceClean(ownerId, target);
  if (url) return { already_made: true, charged: 0, url };
  const estimate = priceFirst("clean_remix_voice", credits, input, note);
  if (estimate) return estimate;
  return createVoiceClean(ownerId, target);
}

/** Lip sync of a video result or an uploaded clip: the mouths follow its own sound. Made once; asking again is free. */
export async function agentLipSync(ownerId: string, raw: unknown) {
  const input = parse(lipSyncInput, raw);
  const target = targetOf(input);
  const { url, credits, note } = await getLipSync(ownerId, target);
  if (url) return { already_made: true, charged: 0, url };
  const estimate = priceFirst("lip_sync_remix_video", credits, input, note);
  if (estimate) return estimate;
  return createLipSync(ownerId, target, credits);
}

/** Separates a named sound from an audio result or reference. A new separation replaces the last. */
export async function agentSfx(ownerId: string, raw: unknown) {
  const input = parse(sfxInput, raw);
  const target = targetOf(input);
  const { credits, note } = await getSfx(ownerId, target);
  const estimate = priceFirst("separate_remix_sound", credits, input, note);
  if (estimate) return estimate;
  return createSfx(ownerId, target, { sound: input.sound });
}

/** Dubs an audio/video result or reference into one language, with the user's voice consent. */
export async function agentDub(ownerId: string, raw: unknown) {
  const input = parse(dubInput, raw);
  const target = targetOf(input);
  const { dubs, credits, note } = await listDubs(ownerId, target);
  const existing = dubs.find((d) => d.language === input.language);
  if (existing) return { already_made: true, charged: 0, dub: existing };
  const estimate = priceFirst("dub_remix_media", credits, input, note);
  if (estimate) return estimate;
  return createDub(ownerId, target, { language: input.language, voiceConsent: true });
}

/** Reads a script with a stock voice and adds it to the project as a reference. */
export async function agentNarration(ownerId: string, raw: unknown) {
  const input = parse(narrationInput, raw);
  await loadProject(ownerId, input.project_id);
  const { credits, note } = await narrationInfo();
  const estimate = priceFirst("narrate_remix_script", credits, input, note);
  if (estimate) return estimate;
  const res = await createNarration(ownerId, input.project_id, { script: input.script, voice: input.voice, language: input.language });
  return { reference: shapeReference(res.reference as Record<string, unknown>), url: (res as { url?: string | null }).url ?? null, charged: res.charged, note: res.note };
}

// ── Deliverables and housekeeping (free; the studio's own services) ─────────
/** A result's social size crops and stills (poster, keyframes, thumbnail) made so far. */
export async function agentListDeliverables(ownerId: string, raw: unknown) {
  const { project_id, version_id } = parse(versionInput, raw);
  const [variants, stills] = await Promise.all([listVariants(ownerId, project_id, version_id), listStills(ownerId, project_id, version_id)]);
  return { variants, stills };
}

/** Crops an image or video result to a social size (16:9, 9:16, 1:1, 4:5). Free, labelled as a crop. */
export async function agentMakeVariant(ownerId: string, raw: unknown) {
  const { project_id, version_id, ratio } = parse(variantInput, raw);
  return { variant: await createVariant(ownerId, project_id, version_id, ratio) };
}

/** Extracts the thumbnail, poster and keyframes of a result. Free, labelled as extracted. */
export async function agentMakeStills(ownerId: string, raw: unknown) {
  const { project_id, version_id } = parse(versionInput, raw);
  return { stills: await createStills(ownerId, project_id, version_id) };
}

/** Saves a result to the Library (private), keeping lineage and licensing; says whether it may be listed and why not. */
export async function agentSaveVersion(ownerId: string, raw: unknown) {
  const { project_id, version_id } = parse(versionInput, raw);
  const saved = await saveVersionToLibrary(ownerId, project_id, version_id);
  return {
    asset_id: saved.assetId,
    already_saved: saved.alreadySaved,
    listable: saved.listable,
    block_reasons: saved.blockReasons ?? [],
    next_action: "Saved privately to the Library. Listing it on the marketplace is a separate step a person takes.",
  };
}

/** Puts the project's references in a new priority order (every reference exactly once). */
export async function agentReorderReferences(ownerId: string, raw: unknown) {
  const { project_id, order } = parse(reorderInput, raw);
  await reorderReferences(ownerId, project_id, order);
  return { reordered: true, order };
}

/** Changes a reference's role, corrects its analysis, or records voice consent (the studio's own checks). */
export async function agentUpdateReference(ownerId: string, raw: unknown) {
  const input = parse(updateReferenceInput, raw);
  const updated = await updateReference(ownerId, input.project_id, input.reference_id, {
    role: input.role,
    dna: input.dna,
    voiceConsent: input.voice_consent,
  });
  return { reference: shapeReference(updated as Record<string, unknown>) };
}

/** Renames a result (shown in the studio and in the saved Library item's title). */
export async function agentRenameVersion(ownerId: string, raw: unknown) {
  const { project_id, version_id, label } = parse(renameVersionInput, raw);
  return { version: await updateVersionLabel(ownerId, project_id, version_id, label) };
}

/** Removes a reference from the project (its file stays; earlier versions keep their record). */
export async function agentRemoveReference(ownerId: string, raw: unknown) {
  const { project_id, reference_id } = parse(removeReferenceInput, raw);
  await deleteReference(ownerId, project_id, reference_id);
  return { removed: true, reference_id };
}

// ── Saved characters and products (cast) ────────────────────────────────────
export async function agentListCast(ownerId: string) {
  return { cast: await listSubjects(ownerId) };
}

export async function agentSaveToCast(ownerId: string, raw: unknown) {
  const input = parse(saveToCastInput, raw);
  const subject = await createSubject(ownerId, { projectId: input.project_id, referenceIds: input.reference_ids, name: input.name, ...(input.kind ? { kind: input.kind } : {}) });
  return { subject, next_action: "Add it to any project with add_cast_to_project." };
}

export async function agentAddCastToProject(ownerId: string, raw: unknown) {
  const input = parse(addCastInput, raw);
  const { pendingIds, ...result } = await addSubjectToProject(ownerId, input.project_id, input.subject_id);
  analyzeSoon(ownerId, input.project_id, pendingIds);
  return result;
}

/** Adds more photos (e.g. other angles) from a project's image references to a saved character or product. */
export async function agentAddCastAngles(ownerId: string, raw: unknown) {
  const input = parse(castAnglesInput, raw);
  return { cast: await addSubjectAngles(ownerId, input.subject_id, { projectId: input.project_id, referenceIds: input.reference_ids }) };
}

/** Deletes a saved character or product (photos a project still uses are kept). */
export async function agentDeleteCast(ownerId: string, raw: unknown) {
  const { subject_id } = parse(deleteCastInput, raw);
  await deleteSubject(ownerId, subject_id);
  return { deleted: true, subject_id };
}
