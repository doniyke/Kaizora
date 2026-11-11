// Production to approval (§19, §39–42): open Remix Studio from the project,
// submit a remix version as a deliverable, creator review, brand review on a
// watermarked preview, and final approval.

import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { REMIX_OUTPUTS_BUCKET } from "@/lib/remix/outputStorage";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { storedMediaType } from "@/lib/remix/mediaTypes";
import { createMarketplaceRemixProject } from "@/lib/remix/projects";
import { audioPreview, watermarkVideo, probeVideoSize } from "@/lib/remix/videoFrames";
import { WATERMARK_TEXT, type Brief } from "@/lib/marketplace/rules";
import { MarketError, assertId, moveStatus, postMessage, projectFor } from "@/lib/marketplace/server";
import { approvedBrief } from "@/lib/marketplace/flow";

export const PROJECT_BUCKET = "mp-project-files";
const MAX_MASTER_BYTES = 200 * 1024 * 1024;

// ── Open Remix Studio with the brief loaded (§19) ──────────────────────────
function briefInstruction(b: Brief): string {
  return [b.creative_direction, b.messaging && `Messaging: ${b.messaging}`, b.call_to_action && `Call to action: ${b.call_to_action}`]
    .filter(Boolean).join(" ").slice(0, 2000);
}

function briefPlan(b: Brief): string {
  return [
    `Objective: ${b.objective}`,
    b.product && `Product: ${b.product}`,
    b.target_audience && `Audience: ${b.target_audience}`,
    b.platform && `Platform: ${b.platform}`,
    `Deliverables: ${b.deliverables.join("; ")}`,
    b.duration_seconds ? `Duration: ${b.duration_seconds}s` : "",
    b.aspect_ratio && `Aspect ratio: ${b.aspect_ratio}`,
    b.tone && `Tone: ${b.tone}`,
    `Licensing: ${b.licensing_requirements}`,
  ].filter(Boolean).join("\n");
}

export async function openStudio(userId: string, projectId: string) {
  const { project, role } = await projectFor(userId, projectId, ["creator"]);
  if (role !== "creator" || project.status !== "production") throw new MarketError(409, "The studio opens once production has started.");
  if (project.remix_project_id) return { remixProjectId: project.remix_project_id, skipped: [] };

  const { content } = await approvedBrief(project);
  const { data: files } = await supabaseAdmin.from("mp_project_files").select("storage_path, media_type, kind").eq("project_id", project.id);
  const { project: remix, skipped } = await createMarketplaceRemixProject(userId, {
    mpProjectId: project.id,
    title: content.title,
    instruction: briefInstruction(content),
    plan: briefPlan(content),
    files: (files ?? []).map((f) => ({ ...f, storage_bucket: PROJECT_BUCKET })),
  });
  await supabaseAdmin.from("mp_projects").update({ remix_project_id: remix.id, updated_at: new Date().toISOString() }).eq("id", project.id);
  await postMessage(project.id, "creator_agent", "Production opened in Remix Studio with the approved brief, brand files and deliverables loaded.");
  return { remixProjectId: remix.id as string, skipped };
}

// ── Watermarked preview (§41) ───────────────────────────────────────────────
function markSvg(width: number, height: number): Buffer {
  const size = Math.max(14, Math.round(Math.min(width, height) / 18));
  const rows = Math.ceil(height / (size * 4)) + 2;
  const lines = Array.from({ length: rows }, (_, i) =>
    `<text x="${-width / 2}" y="${i * size * 4}" font-size="${size}" font-family="Arial, sans-serif" font-weight="700" fill="#ffffff" fill-opacity="0.38" stroke="#000000" stroke-opacity="0.25" stroke-width="1">${`${WATERMARK_TEXT}     `.repeat(6)}</text>`,
  ).join("");
  return Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><g transform="rotate(-24 ${width / 2} ${height / 2})">${lines}</g></svg>`);
}

export async function makePreview(master: Buffer, media: "image" | "video" | "audio"): Promise<{ data: Buffer; ext: string; mime: string }> {
  if (media === "image") {
    const meta = await sharp(master).metadata();
    const w = meta.width ?? 1024;
    const h = meta.height ?? 1024;
    // Previews are also capped at 1600px so the master's full resolution stays protected.
    const scale = Math.min(1, 1600 / Math.max(w, h));
    const pw = Math.round(w * scale);
    const ph = Math.round(h * scale);
    const data = await sharp(master).resize(pw, ph).composite([{ input: markSvg(pw, ph) }]).jpeg({ quality: 82 }).toBuffer();
    return { data, ext: "jpg", mime: "image/jpeg" };
  }
  if (media === "video") {
    const { width, height } = await probeVideoSize(master);
    const overlay = await sharp(markSvg(width, height)).png().toBuffer();
    return { data: await watermarkVideo(master, overlay), ext: "mp4", mime: "video/mp4" };
  }
  return { data: await audioPreview(master), ext: "mp3", mime: "audio/mpeg" };
}

// ── Creator submits a remix version as the deliverable (§39) ────────────────
export async function submitDeliverable(userId: string, projectId: string, versionId: unknown, label: unknown) {
  const { project, role } = await projectFor(userId, projectId, ["creator"]);
  if (role !== "creator" || project.status !== "production") throw new MarketError(409, "Deliverables can be submitted during production.");
  if (!project.remix_project_id) throw new MarketError(409, "Open the project in Remix Studio first.");
  const { data: version } = await supabaseAdmin
    .from("remix_versions").select("id, project_id, owner_id, media_type, output_path")
    .eq("id", assertId(versionId, "version id")).maybeSingle();
  if (!version || version.owner_id !== userId || version.project_id !== project.remix_project_id) {
    throw new MarketError(404, "That version isn't part of this project's studio work.");
  }

  // Copy the master out of the 30-day remix storage into the project's private files.
  const { data: blob, error: dlError } = await supabaseAdmin.storage.from(REMIX_OUTPUTS_BUCKET).download(version.output_path);
  if (dlError || !blob) throw new MarketError(410, "This version's file is no longer available.");
  if (blob.size > MAX_MASTER_BYTES) throw new MarketError(413, "This file is too large to deliver.");
  const master = Buffer.from(await blob.arrayBuffer());
  const { ext, mime } = storedMediaType(version.media_type, blob.type);
  const stamp = Date.now();
  const masterPath = `${project.id}/deliverables/${stamp}-master.${ext}`;
  const up = await supabaseAdmin.storage.from(PROJECT_BUCKET).upload(masterPath, master, { contentType: mime });
  if (up.error) throw new Error(up.error.message);

  let previewPath: string | null = null;
  try {
    const preview = await makePreview(master, version.media_type);
    previewPath = `${project.id}/deliverables/${stamp}-preview.${preview.ext}`;
    const pu = await supabaseAdmin.storage.from(PROJECT_BUCKET).upload(previewPath, preview.data, { contentType: preview.mime });
    if (pu.error) throw new Error(pu.error.message);
  } catch (error) {
    await supabaseAdmin.storage.from(PROJECT_BUCKET).remove([masterPath]);
    throw new MarketError(502, `The watermarked preview couldn't be made: ${(error as Error).message.slice(0, 200)}`);
  }

  const { data, error } = await supabaseAdmin.from("mp_deliverables").insert({
    project_id: project.id, creator_id: userId, remix_version_id: version.id, media_type: version.media_type,
    master_path: masterPath, preview_path: previewPath, label: typeof label === "string" ? label.trim().slice(0, 120) || null : null,
  }).select("*").single();
  if (error) throw new Error(error.message);
  await moveStatus(project, "creator_review", userId, "Build submitted for creator review");
  return data;
}

async function latestDeliverable(projectId: string, statuses: string[]) {
  const { data } = await supabaseAdmin.from("mp_deliverables").select("*").eq("project_id", projectId)
    .in("status", statuses).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) throw new MarketError(404, "No deliverable is waiting for review.");
  return data;
}

// ── Creator review (§39), then brand review (§40) ───────────────────────────
export async function creatorReview(userId: string, projectId: string, decision: unknown, note: unknown) {
  const { project, role } = await projectFor(userId, projectId, ["creator"]);
  if (role !== "creator" || project.status !== "creator_review") throw new MarketError(409, "Nothing is waiting for your review.");
  if (decision !== "approved" && decision !== "changes_requested") throw new MarketError(400, "Approve it for the brand, or send it back to production.");
  const d = await latestDeliverable(project.id, ["submitted"]);
  const text = typeof note === "string" ? note.trim().slice(0, 2000) : null;
  await supabaseAdmin.from("mp_reviews").insert({ project_id: project.id, deliverable_id: d.id, stage: "creator", reviewer_id: userId, decision, note: text });
  if (decision === "approved") {
    await moveStatus(project, "brand_review", userId, "Submitted to the brand");
    await postMessage(project.id, "creator_agent", `The creator approved the build${d.label ? ` "${d.label}"` : ""} and submitted it for brand review.`, { decision: true });
  } else {
    await supabaseAdmin.from("mp_deliverables").update({ status: "changes_requested" }).eq("id", d.id);
    await moveStatus(project, "production", userId, "Creator sent the build back to production");
  }
}

export async function brandReview(userId: string, projectId: string, decision: unknown, note: unknown) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (project.status !== "brand_review") throw new MarketError(409, "Nothing is waiting for your review.");
  if (decision !== "approved" && decision !== "changes_requested" && decision !== "rejected") {
    throw new MarketError(400, "Approve, request changes, or reject.");
  }
  const d = await latestDeliverable(project.id, ["submitted"]);
  const text = typeof note === "string" ? note.trim().slice(0, 2000) : null;
  await supabaseAdmin.from("mp_reviews").insert({ project_id: project.id, deliverable_id: d.id, stage: "brand", reviewer_id: userId, decision, note: text });
  if (decision === "approved") {
    await supabaseAdmin.from("mp_deliverables").update({ status: "approved" }).eq("id", d.id);
    await moveStatus(project, "watermarked_approval", userId, "Brand approved the watermarked build");
    await postMessage(project.id, "brand_agent", "The brand approved the watermarked version. Final approval and payment release the unwatermarked master.", { decision: true });
  } else {
    await supabaseAdmin.from("mp_deliverables").update({ status: decision === "rejected" ? "rejected" : "changes_requested" }).eq("id", d.id);
    await moveStatus(project, "production", userId, decision === "rejected" ? "Brand rejected the build" : "Brand requested changes");
    await postMessage(project.id, "brand_agent", `The brand ${decision === "rejected" ? "rejected the build" : "asked for revisions"}${text ? `: ${text}` : "."}`, { decision: true });
  }
}

/** Final approval (§42): records who approved what, plus the brand's rating. Payment follows. */
export async function finalApprove(userId: string, projectId: string, rating: unknown, note: unknown) {
  const { project } = await projectFor(userId, projectId, ["brand"]);
  if (project.status !== "watermarked_approval") throw new MarketError(409, "Approve the watermarked version first.");
  const stars = typeof rating === "number" && Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null;
  const d = await latestDeliverable(project.id, ["approved"]);
  await supabaseAdmin.from("mp_reviews").insert({
    project_id: project.id, deliverable_id: d.id, stage: "final", reviewer_id: userId, decision: "approved",
    note: typeof note === "string" ? note.trim().slice(0, 2000) || null : null, rating: stars,
  });
  const updated = await moveStatus(project, "final_approval", userId, "Final approval given");
  await postMessage(project.id, "system", "Final approval recorded. Payment releases the final version and activates exclusive rights.", { decision: true });
  return updated;
}

// ── File access: preview until paid, master after (§41, §60) ────────────────
export async function deliverableLinks(userId: string, projectId: string) {
  const { project, role } = await projectFor(userId, projectId, ["brand", "creator"]);
  const { data: list } = await supabaseAdmin.from("mp_deliverables").select("*").eq("project_id", project.id).order("created_at", { ascending: false });
  const paid = project.payment_status === "paid";
  return Promise.all((list ?? []).map(async (d) => {
    // The creator always sees their master; the brand gets the master only once paid.
    const canMaster = role === "creator" || (paid && d.status === "released");
    return {
      id: d.id, label: d.label, media_type: d.media_type, status: d.status, created_at: d.created_at,
      preview_url: d.preview_path ? await storageFileUrl(PROJECT_BUCKET, d.preview_path) : null,
      master_url: canMaster ? await storageFileUrl(PROJECT_BUCKET, d.master_path) : null,
      watermarked: !canMaster,
    };
  }));
}
