import { supabaseAdmin } from "@/lib/supabaseServer";
import { pictureLimitProblem } from "@/lib/remix/elementLimitRules";
import { ProjectError, assertUuid } from "@/lib/remix/projects";
import { lookupRemixRights } from "@/lib/remix/rights";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { MAX_REFERENCES_PER_PROJECT } from "@/lib/remix/projectRules";
import {
  MAX_SUBJECTS_PER_USER,
  addAnglesInput,
  createSubjectInput,
  kindFromRole,
  savedFilePath,
  shapeSubject,
  subjectFileSchema,
  subjectFilesProblem,
  type SubjectFile,
} from "@/lib/remix/savedSubjectRules";

const UPLOAD_BUCKET = "remix-references";

function issue(e: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  return `${e.issues[0]?.path.join(".") || "input"}: ${e.issues[0]?.message || "invalid"}`;
}

async function ownedSubject(userId: string, subjectId: string) {
  const { data, error } = await supabaseAdmin
    .from("remix_saved_subjects")
    .select("*")
    .eq("id", assertUuid(subjectId, "saved character id"))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.owner_id !== userId) throw new ProjectError(404, "Saved character or product not found.");
  return data as { id: string; owner_id: string; name: string; kind: string; files: SubjectFile[]; updated_at: string };
}

/** The creator's saved characters and products, each with a short-lived thumbnail link. */
export async function listSubjects(userId: string) {
  const { data, error } = await supabaseAdmin
    .from("remix_saved_subjects")
    .select("id, name, kind, files, updated_at")
    .eq("owner_id", userId)
    .order("updated_at", { ascending: false })
    .limit(MAX_SUBJECTS_PER_USER);
  if (error) throw new Error(error.message);
  return Promise.all(
    (data || []).map(async (row) => {
      // The sheet (every view in one picture) is the face of a saved character or outfit.
      const files = row.files as SubjectFile[];
      const first = files.find((f) => (f.dna as { sheet?: boolean } | null)?.sheet === true) ?? files[0];
      return { ...shapeSubject(row), thumbnail_url: first ? await storageFileUrl(first.storage_bucket, first.storage_path) : null };
    }),
  );
}

/** Names and kinds of the creator's saved library, for the studio agent (no picture links). */
export async function listSubjectNames(userId: string): Promise<Array<{ id: string; name: string; kind: string }>> {
  const { data, error } = await supabaseAdmin
    .from("remix_saved_subjects")
    .select("id, name, kind")
    .eq("owner_id", userId)
    .order("updated_at", { ascending: false })
    .limit(MAX_SUBJECTS_PER_USER);
  if (error) throw new Error(error.message);
  return (data || []).map((row) => ({ id: row.id as string, name: String(row.name ?? ""), kind: String(row.kind ?? "") }));
}

/** Project references (images only) as saved files: uploads get a private copy, Library assets stay linked. */
async function filesFromReferences(userId: string, projectId: string, referenceIds: string[], subjectId: string, startIndex: number) {
  const { data: refs, error } = await supabaseAdmin
    .from("remix_references")
    .select("id, owner_id, media_type, role, storage_bucket, storage_path, source_asset_id, ownership, dna")
    .eq("project_id", projectId)
    .in("id", referenceIds);
  if (error) throw new Error(error.message);
  const ordered = referenceIds.map((id) => (refs || []).find((r) => r.id === id));
  if (ordered.some((r) => !r || r.owner_id !== userId)) throw new ProjectError(404, "Reference not found.");
  const problem = subjectFilesProblem(ordered as Array<{ media_type: string }>, startIndex);
  if (problem) throw new ProjectError(422, problem);

  const files: SubjectFile[] = [];
  const copied: string[] = [];
  try {
    for (const [i, ref] of (ordered as NonNullable<(typeof ordered)[number]>[]).entries()) {
      if (ref.source_asset_id) {
        files.push({ storage_bucket: ref.storage_bucket, storage_path: ref.storage_path, source_asset_id: ref.source_asset_id, ownership: ref.ownership, dna: ref.dna ?? null });
        continue;
      }
      const { data: blob, error: readError } = await supabaseAdmin.storage.from(ref.storage_bucket).download(ref.storage_path);
      if (readError || !blob) throw new ProjectError(410, "One of the photos is no longer available.");
      const path = savedFilePath(userId, subjectId, startIndex + i, ref.storage_path);
      const { error: uploadError } = await supabaseAdmin.storage
        .from(UPLOAD_BUCKET)
        .upload(path, Buffer.from(await blob.arrayBuffer()), { contentType: blob.type || "image/png", upsert: true });
      if (uploadError) throw new Error(`Saving the photo failed: ${uploadError.message}`);
      copied.push(path);
      files.push({ storage_bucket: UPLOAD_BUCKET, storage_path: path, source_asset_id: null, ownership: ref.ownership, dna: ref.dna ?? null });
    }
  } catch (error) {
    if (copied.length) await supabaseAdmin.storage.from(UPLOAD_BUCKET).remove(copied).catch(() => {});
    throw error;
  }
  return { files: files.map((f) => subjectFileSchema.parse(f)), copied, firstRole: (ordered[0] as { role: string }).role };
}

/** Saves 1-5 image references of a project as a named character or product. */
export async function createSubject(userId: string, raw: unknown) {
  const parsed = createSubjectInput.safeParse(raw);
  if (!parsed.success) throw new ProjectError(400, issue(parsed.error));
  const { projectId, referenceIds, name } = parsed.data;

  const { count } = await supabaseAdmin.from("remix_saved_subjects").select("id", { count: "exact", head: true }).eq("owner_id", userId);
  if ((count ?? 0) >= MAX_SUBJECTS_PER_USER) throw new ProjectError(422, `You can save up to ${MAX_SUBJECTS_PER_USER} characters and products. Delete one first.`);

  const { data: row, error } = await supabaseAdmin
    .from("remix_saved_subjects")
    .insert({ owner_id: userId, name, kind: parsed.data.kind ?? "other", files: [] })
    .select("id")
    .single();
  if (error || !row) throw new Error(error?.message || "Saving failed.");
  try {
    const { files, firstRole } = await filesFromReferences(userId, projectId, referenceIds, row.id, 0);
    const { data: saved, error: updateError } = await supabaseAdmin
      .from("remix_saved_subjects")
      .update({ files, kind: parsed.data.kind ?? kindFromRole(firstRole), updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .select("id, name, kind, files, updated_at")
      .single();
    if (updateError || !saved) throw new Error(updateError?.message || "Saving failed.");
    return shapeSubject(saved);
  } catch (error) {
    // Never leave an empty saved subject behind.
    await supabaseAdmin.from("remix_saved_subjects").delete().eq("id", row.id);
    throw error;
  }
}

/** Adds more photos (e.g. other angles) to a saved character or product. */
export async function addSubjectAngles(userId: string, subjectId: string, raw: unknown) {
  const parsed = addAnglesInput.safeParse(raw);
  if (!parsed.success) throw new ProjectError(400, issue(parsed.error));
  const subject = await ownedSubject(userId, subjectId);
  const { files } = await filesFromReferences(userId, parsed.data.projectId, parsed.data.referenceIds, subject.id, subject.files.length);
  const { data: saved, error } = await supabaseAdmin
    .from("remix_saved_subjects")
    .update({ files: [...subject.files, ...files], updated_at: new Date().toISOString() })
    .eq("id", subject.id)
    .select("id, name, kind, files, updated_at")
    .single();
  if (error || !saved) throw new Error(error?.message || "Saving failed.");
  return shapeSubject(saved);
}

/**
 * Deletes a saved subject and its private photo copies (Library assets are
 * untouched). A copy that a project still uses as a reference is kept, so
 * projects the subject was added to keep working.
 */
export async function deleteSubject(userId: string, subjectId: string) {
  const subject = await ownedSubject(userId, subjectId);
  const own = subject.files
    .filter((f) => f.storage_bucket === UPLOAD_BUCKET && f.storage_path.startsWith(`${userId}/saved/${subject.id}/`))
    .map((f) => f.storage_path);
  const { error } = await supabaseAdmin.from("remix_saved_subjects").delete().eq("id", subject.id);
  if (error) throw new Error(error.message);
  if (own.length === 0) return;
  const { data: inUse, error: useError } = await supabaseAdmin
    .from("remix_references")
    .select("storage_path")
    .eq("owner_id", userId)
    .eq("storage_bucket", UPLOAD_BUCKET)
    .in("storage_path", own);
  // If the check fails, keep every copy: an orphaned file is safer than a broken reference.
  if (useError) return;
  const used = new Set((inUse || []).map((r) => r.storage_path));
  const unused = own.filter((p) => !used.has(p));
  if (unused.length) await supabaseAdmin.storage.from(UPLOAD_BUCKET).remove(unused).catch(() => {});
}

/**
 * Adds a saved character or product to a project as ready references (with
 * their saved analysis, so nothing is re-analysed). Library assets are
 * re-checked for remix rights now; uploads keep the rights confirmed when
 * they were first added.
 */
export async function addSubjectToProject(userId: string, projectId: string, subjectId: string) {
  const pid = assertUuid(projectId, "project id");
  const { data: project } = await supabaseAdmin.from("remix_projects").select("id, owner_id").eq("id", pid).maybeSingle();
  if (!project || project.owner_id !== userId) throw new ProjectError(404, "Project not found.");
  const subject = await ownedSubject(userId, subjectId);
  if (subject.files.length === 0) throw new ProjectError(422, "This saved character or product has no photos.");

  const { data: existing, count } = await supabaseAdmin
    .from("remix_references")
    .select("id, role, position, media_type, dna", { count: "exact" })
    .eq("project_id", pid);
  const start = count ?? 0;
  // Counted the way the model gets them: a sheet and one photo, not every angle (elementLimitRules.ts).
  const problem = pictureLimitProblem(
    existing ?? [],
    subject.files.map((f, i) => ({ id: `new-${i}`, role: subject.kind, position: start + i, media_type: "image", dna: f.dna ?? null })),
  );
  if (problem) throw new ProjectError(422, problem);
  if (start + subject.files.length > MAX_REFERENCES_PER_PROJECT) {
    throw new ProjectError(422, `A project can have at most ${MAX_REFERENCES_PER_PROJECT} references; this would add ${subject.files.length}.`);
  }
  for (const file of subject.files) {
    if (!file.source_asset_id) continue;
    const lookup = await lookupRemixRights(userId, file.source_asset_id);
    if (!lookup.found || !lookup.rights.canRemix) {
      throw new ProjectError(403, `You no longer have remix rights to one of ${subject.name}'s photos.`);
    }
  }

  const now = new Date().toISOString();
  const rows = subject.files.map((f, i) => ({
    project_id: pid,
    owner_id: userId,
    storage_bucket: f.storage_bucket,
    storage_path: f.storage_path,
    source_asset_id: f.source_asset_id,
    media_type: "image",
    role: subject.kind,
    ownership: f.ownership,
    rights_confirmed: f.ownership === "external",
    rights_confirmed_at: f.ownership === "external" ? now : null,
    // Every picture carries the saved name, so the agent and the prompt know it by that name.
    dna: f.dna ? { ...(f.dna as Record<string, unknown>), name: (f.dna as { name?: string }).name || subject.name } : null,
    dna_status: f.dna ? "ready" : "pending",
    position: start + i,
  }));
  const { data, error } = await supabaseAdmin.from("remix_references").insert(rows).select("id, dna_status");
  if (error) throw new Error(error.message);
  await supabaseAdmin.from("remix_projects").update({ updated_at: now }).eq("id", pid);
  return { added: data?.length ?? 0, name: subject.name, pendingIds: (data ?? []).filter((r) => r.dna_status !== "ready").map((r) => r.id as string) };
}
