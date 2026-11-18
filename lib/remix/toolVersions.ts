// A tool's result becomes a version (Charles 2026-11-16: "I can watch the created version here but it
// doesn't became a version in the canvas"). Captions burned in, an upscale, a dub or a cleaned voice
// of a result is added as a new version under it, like a generation: it shows in the version list,
// can be compared, saved to the Library, or used by another tool. The file is copied, so removing the
// version never removes the tool's own file. A copy of the same kind (captions, an upscale, a video's
// dub) keeps the result's checks and AI rating: the elements in it are the same.

import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { fetchWithLimit } from "@/lib/remix/safeFetch";

const MAX_BYTES = 500 * 1024 * 1024;
const EXT: Record<"image" | "video" | "audio", { ext: string; type: string }> = {
  video: { ext: "mp4", type: "video/mp4" },
  audio: { ext: "mp3", type: "audio/mpeg" },
  image: { ext: "png", type: "image/png" },
};

/**
 * A tool's output from one of the project's own files (a lip-synced copy of an uploaded clip) becomes
 * the project's first-level version, so it opens on the canvas like a generation. Null (and logged)
 * when it can't: the tool's own file is still there.
 */
export async function addProjectToolVersion(input: { ownerId: string; projectId: string; url: string; mediaType: "image" | "video" | "audio"; label: string }): Promise<string | null> {
  try {
    const { data: project } = await supabaseAdmin.from("remix_projects").select("id, owner_id").eq("id", input.projectId).maybeSingle();
    if (!project || project.owner_id !== input.ownerId) return null;
    const { buffer } = await fetchWithLimit(input.url, MAX_BYTES);
    const { ext, type } = EXT[input.mediaType];
    const path = `${input.ownerId}/tool-versions/${randomUUID()}.${ext}`;
    const { error: uploadError } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).upload(path, buffer, { contentType: type, upsert: false });
    if (uploadError) throw new Error(uploadError.message);
    const { data, error } = await supabaseAdmin
      .from("remix_versions")
      .insert({ project_id: input.projectId, owner_id: input.ownerId, media_type: input.mediaType, output_path: path, validation: {}, label: input.label.slice(0, 80) })
      .select("id")
      .single();
    if (error || !data) {
      await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).remove([path]).catch(() => undefined);
      throw new Error(error?.message ?? "No version");
    }
    await supabaseAdmin.from("remix_projects").update({ updated_at: new Date().toISOString() }).eq("id", input.projectId);
    return data.id as string;
  } catch (error) {
    console.error("[remix/tool-versions] could not add the project version", { project: input.projectId, label: input.label, message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/**
 * Adds the tool's output as a new version under the result it was made from. Null (and logged) when
 * it can't: the tool's output is still there, so the tool itself never fails because of this.
 */
export async function addToolVersion(input: {
  ownerId: string;
  sourceVersionId: string;
  url: string;
  mediaType: "image" | "video" | "audio";
  label: string;
}): Promise<string | null> {
  try {
    const { data: source } = await supabaseAdmin
      .from("remix_versions")
      .select("id, project_id, owner_id, blueprint_id, media_type, validation")
      .eq("id", input.sourceVersionId)
      .maybeSingle();
    if (!source || source.owner_id !== input.ownerId) return null;
    const { buffer } = await fetchWithLimit(input.url, MAX_BYTES);
    const { ext, type } = EXT[input.mediaType];
    const path = `${input.ownerId}/tool-versions/${randomUUID()}.${ext}`;
    const { error: uploadError } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).upload(path, buffer, { contentType: type, upsert: false });
    if (uploadError) throw new Error(uploadError.message);
    const { data, error } = await supabaseAdmin
      .from("remix_versions")
      .insert({
        project_id: source.project_id,
        owner_id: input.ownerId,
        parent_version_id: source.id,
        blueprint_id: source.blueprint_id,
        media_type: input.mediaType,
        output_path: path,
        validation: source.media_type === input.mediaType ? (source.validation ?? {}) : {},
        label: input.label.slice(0, 80),
      })
      .select("id")
      .single();
    if (error || !data) {
      await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).remove([path]).catch(() => undefined);
      throw new Error(error?.message ?? "No version");
    }
    await supabaseAdmin.from("remix_projects").update({ updated_at: new Date().toISOString() }).eq("id", source.project_id);
    return data.id as string;
  } catch (error) {
    console.error("[remix/tool-versions] could not add the version", { source: input.sourceVersionId, label: input.label, message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
