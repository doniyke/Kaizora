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
import {
  NARRATION_ACTION_KEY,
  NARRATION_MODEL,
  NARRATION_NOTE,
  buildNarrationInput,
  narrationOptionsSchema,
  narrationPath,
  parseNarrationOutput,
} from "@/lib/remix/narrationRules";

const UPLOAD_BUCKET = "remix-references";
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

/** The price of a narration (0 until the superadmin sets one). */
export async function narrationInfo() {
  return { credits: await getActionCost(NARRATION_ACTION_KEY), note: NARRATION_NOTE };
}

const busyUsers = new Set<string>();

/**
 * Reads a script aloud with a stock voice and adds the audio to the project
 * as a reference (the same checks as an upload: length, size, file type).
 * Room in the project is checked before anything is charged.
 */
export async function createNarration(userId: string, projectId: string, raw: unknown) {
  const parsed = narrationOptionsSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, "Write a script (up to 5,000 characters) and choose a voice.");
  if (busyUsers.has(userId)) throw new ProjectError(429, "A narration is still being made. Try again when it finishes.");
  busyUsers.add(userId);
  try {
    const { references } = await loadProject(userId, projectId);
    if (references.length >= MAX_REFERENCES_PER_PROJECT) {
      throw new ProjectError(422, `A project can have at most ${MAX_REFERENCES_PER_PROJECT} references.`);
    }

    const cost = await getActionCost(NARRATION_ACTION_KEY);
    const reservation = await reserveCredits(userId, NARRATION_ACTION_KEY, cost, "Remix narration");
    if (!reservation.success) throw new ProjectError(402, reservation.error);

    const path = narrationPath(userId, randomUUID());
    let reference;
    try {
      ensureConfigured();
      const res = await fal.subscribe(NARRATION_MODEL, { input: buildNarrationInput(parsed.data) as never, logs: false });
      const out = parseNarrationOutput(res.data);
      if (!out.ok) throw new Error(out.error);
      const { buffer } = await fetchWithLimit(out.url, MAX_AUDIO_BYTES);
      if (!expectMedia(buffer, "audio")) throw new Error("Narration returned a file that is not audio.");
      const { error } = await supabaseAdmin.storage.from(UPLOAD_BUCKET).upload(path, buffer, { contentType: "audio/mpeg", upsert: false });
      if (error) throw new Error(`Upload failed: ${error.message}`);
      // Kaizora made this file for the creator, so the rights are theirs to use.
      reference = await addReference(userId, projectId, { storagePath: path, rightsConfirmed: true, role: "other" });
    } catch (error) {
      await refundCreditReservation(reservation.reservationId, "remix narration failed");
      await supabaseAdmin.storage.from(UPLOAD_BUCKET).remove([path]).catch(() => {});
      // e.g. a script that reads longer than 5 minutes: the reference rules refuse it.
      if (error instanceof ProjectError) {
        throw new ProjectError(error.status, `${error.message}${reservation.reservationId ? " Your credits were refunded." : ""}`);
      }
      console.error("[remix/narration] failed", { message: error instanceof Error ? error.message : String(error) });
      throw new ProjectError(502, `Narration failed.${reservation.reservationId ? " Your credits were refunded." : ""}`);
    }

    await settleCreditReservation(reservation.reservationId);
    // Billed per 1,000 characters of the script.
    void logFalUsage(NARRATION_MODEL, { user_id: userId, feature: NARRATION_ACTION_KEY, units: parsed.data.script.length / 1000 });
    // A link to play it on the canvas right away (Charles 2026-11-16: tools should show like a generation).
    const url = await storageFileUrl(UPLOAD_BUCKET, path).catch(() => null);
    return { reference, url, charged: reservation.reservationId ? cost : 0, note: NARRATION_NOTE };
  } finally {
    busyUsers.delete(userId);
  }
}
