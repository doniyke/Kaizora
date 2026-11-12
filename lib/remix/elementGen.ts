import { randomUUID } from "node:crypto";
import { fal } from "@fal-ai/client";
import { logFalUsage } from "@/lib/ai/genUsage";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { ProjectError, addReference, loadProject } from "@/lib/remix/projects";
import { MAX_REFERENCES_PER_PROJECT } from "@/lib/remix/projectRules";
import { fetchWithLimit } from "@/lib/remix/safeFetch";
import { expectMedia } from "@/lib/remix/fileSniff";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { extractVideoFrames } from "@/lib/remix/videoFrames";
import {
  ELEMENT_ACTION_KEY,
  ELEMENT_ASPECT,
  ELEMENT_EDIT_MODEL,
  ELEMENT_TEXT_MODEL,
  VIDEO_CHARACTER_FRAMES,
  buildCharacterFromVideoPrompt,
  buildElementPrompt,
  elementPath,
  generateElementSchema,
  parseElementOutput,
} from "@/lib/remix/elementGenRules";

const UPLOAD_BUCKET = "remix-references";
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

/** The price of one generated picture. */
export async function elementPictureCost() {
  return { credits: await getActionCost(ELEMENT_ACTION_KEY) };
}

const busyUsers = new Set<string>();

/**
 * Makes one picture of an element (the first from the description, the others
 * from the first picture) and adds it to the project with the element's role.
 * Room is checked before anything is charged; a failure refunds the credits.
 */
export async function generateElementPicture(userId: string, projectId: string, raw: unknown) {
  const parsed = generateElementSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, parsed.error.issues[0]?.message?.startsWith("String") ? "Describe it in 5 to 500 characters." : parsed.error.issues[0]?.message ?? "Invalid request.");
  const { kind, description, view, fromReferenceId, fromVideoReferenceId } = parsed.data;
  if (busyUsers.has(userId)) throw new ProjectError(429, "A picture is still being made. Try again when it finishes.");
  busyUsers.add(userId);
  try {
    const { references } = await loadProject(userId, projectId);
    if (references.length >= MAX_REFERENCES_PER_PROJECT) {
      throw new ProjectError(422, `A project can have at most ${MAX_REFERENCES_PER_PROJECT} references.`);
    }
    let sourceUrl: string | null = null;
    if (fromReferenceId) {
      const source = (references as Array<{ id: string; media_type: string; storage_bucket: string; storage_path: string }>).find((r) => r.id === fromReferenceId);
      if (!source || source.media_type !== "image") throw new ProjectError(404, "The first picture is no longer in this project.");
      sourceUrl = await storageFileUrl(source.storage_bucket, source.storage_path, 600);
      if (!sourceUrl) throw new ProjectError(410, "The first picture is no longer available.");
    }

    // A character taken from a video: the clip is checked here, its frames are read after the credits are held.
    let videoUrl: string | null = null;
    if (fromVideoReferenceId) {
      const clip = (references as Array<{ id: string; media_type: string; storage_bucket: string; storage_path: string }>).find((r) => r.id === fromVideoReferenceId);
      if (!clip || clip.media_type !== "video") throw new ProjectError(404, "That video is no longer in this project.");
      videoUrl = await storageFileUrl(clip.storage_bucket, clip.storage_path, 600);
      if (!videoUrl) throw new ProjectError(410, "That video is no longer available.");
    }

    const cost = await getActionCost(ELEMENT_ACTION_KEY);
    const reservation = await reserveCredits(userId, ELEMENT_ACTION_KEY, cost, `Remix new ${kind}`);
    if (!reservation.success) throw new ProjectError(402, reservation.error);

    const model = sourceUrl || videoUrl ? ELEMENT_EDIT_MODEL : ELEMENT_TEXT_MODEL;
    const path = elementPath(userId, kind, randomUUID());
    let reference;
    try {
      ensureConfigured();
      let frameUrls: string[] = [];
      if (videoUrl) {
        const { buffer: clipBytes } = await fetchWithLimit(videoUrl, MAX_VIDEO_BYTES);
        if (!expectMedia(clipBytes, "video")) throw new ProjectError(415, "That file is not a video.");
        const frames = await extractVideoFrames(clipBytes, VIDEO_CHARACTER_FRAMES);
        frameUrls = await Promise.all(frames.map((f) => fal.storage.upload(new Blob([new Uint8Array(f)], { type: "image/png" }))));
      }
      const prompt = videoUrl ? buildCharacterFromVideoPrompt(description) : buildElementPrompt(kind, description, view, Boolean(sourceUrl));
      const input = videoUrl
        ? { prompt, image_urls: frameUrls, aspect_ratio: ELEMENT_ASPECT[kind], num_images: 1 }
        : sourceUrl
        ? { prompt, image_urls: [sourceUrl], aspect_ratio: ELEMENT_ASPECT[kind], num_images: 1 }
        : { prompt, aspect_ratio: ELEMENT_ASPECT[kind], num_images: 1 };
      const res = await fal.subscribe(model, { input: input as never, logs: false });
      const out = parseElementOutput(res.data);
      if (!out.ok) throw new Error(out.error);
      const { buffer } = await fetchWithLimit(out.url, MAX_IMAGE_BYTES);
      if (!expectMedia(buffer, "image")) throw new Error("The model returned a file that is not an image.");
      const { error } = await supabaseAdmin.storage.from(UPLOAD_BUCKET).upload(path, buffer, { contentType: "image/png", upsert: false });
      if (error) throw new Error(`Upload failed: ${error.message}`);
      // Kaizora made this picture for the creator, so the rights are theirs to use.
      reference = await addReference(userId, projectId, { storagePath: path, rightsConfirmed: true, role: kind });
    } catch (error) {
      await refundCreditReservation(reservation.reservationId, `remix new ${kind} failed`);
      await supabaseAdmin.storage.from(UPLOAD_BUCKET).remove([path]).catch(() => {});
      if (error instanceof ProjectError) {
        throw new ProjectError(error.status, `${error.message}${reservation.reservationId ? " Your credits were refunded." : ""}`);
      }
      console.error("[remix/element-gen] failed", { kind, view, message: error instanceof Error ? error.message : String(error) });
      throw new ProjectError(502, `The picture could not be made.${reservation.reservationId ? " Your credits were refunded." : ""}`);
    }

    await settleCreditReservation(reservation.reservationId);
    void logFalUsage(model, { user_id: userId, feature: `remix_new_${kind}`, units: 1 });
    return { reference, charged: reservation.reservationId ? cost : 0 };
  } finally {
    busyUsers.delete(userId);
  }
}
