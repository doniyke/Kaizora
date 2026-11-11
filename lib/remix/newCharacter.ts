import { randomUUID } from "node:crypto";
import { fal } from "@fal-ai/client";
import { logFalUsage } from "@/lib/ai/genUsage";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { ProjectError, addReference, loadProject } from "@/lib/remix/projects";
import { MAX_REFERENCES_PER_PROJECT } from "@/lib/remix/projectRules";
import { fetchWithLimit } from "@/lib/remix/safeFetch";
import { expectMedia } from "@/lib/remix/fileSniff";
import {
  NEW_CHARACTER_ACTION_KEY,
  NEW_CHARACTER_MODEL,
  buildCharacterPrompt,
  characterPath,
  newCharacterSchema,
  parseCharacterOutput,
} from "@/lib/remix/newCharacterRules";

const UPLOAD_BUCKET = "remix-references";
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

/** The price of a new character (one image at the superadmin's image price). */
export async function newCharacterInfo() {
  return { credits: await getActionCost(NEW_CHARACTER_ACTION_KEY) };
}

const busyUsers = new Set<string>();

/**
 * Makes a character from a description and adds it to the project as a
 * character reference (the same checks as an upload). Room in the project is
 * checked before anything is charged; a failure refunds the credits.
 */
export async function createCharacter(userId: string, projectId: string, raw: unknown) {
  const parsed = newCharacterSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, "Describe the character (5 to 500 characters).");
  if (busyUsers.has(userId)) throw new ProjectError(429, "A character is still being made. Try again when it finishes.");
  busyUsers.add(userId);
  try {
    const { references } = await loadProject(userId, projectId);
    if (references.length >= MAX_REFERENCES_PER_PROJECT) {
      throw new ProjectError(422, `A project can have at most ${MAX_REFERENCES_PER_PROJECT} references.`);
    }

    const cost = await getActionCost(NEW_CHARACTER_ACTION_KEY);
    const reservation = await reserveCredits(userId, NEW_CHARACTER_ACTION_KEY, cost, "Remix new character");
    if (!reservation.success) throw new ProjectError(402, reservation.error);

    const path = characterPath(userId, randomUUID());
    let reference;
    try {
      ensureConfigured();
      const res = await fal.subscribe(NEW_CHARACTER_MODEL, {
        input: { prompt: buildCharacterPrompt(parsed.data.description), aspect_ratio: "3:4", num_images: 1 } as never,
        logs: false,
      });
      const out = parseCharacterOutput(res.data);
      if (!out.ok) throw new Error(out.error);
      const { buffer } = await fetchWithLimit(out.url, MAX_IMAGE_BYTES);
      if (!expectMedia(buffer, "image")) throw new Error("The model returned a file that is not an image.");
      const { error } = await supabaseAdmin.storage.from(UPLOAD_BUCKET).upload(path, buffer, { contentType: "image/png", upsert: false });
      if (error) throw new Error(`Upload failed: ${error.message}`);
      // Kaizora made this picture for the creator, so the rights are theirs to use.
      reference = await addReference(userId, projectId, { storagePath: path, rightsConfirmed: true, role: "character" });
    } catch (error) {
      await refundCreditReservation(reservation.reservationId, "remix new character failed");
      await supabaseAdmin.storage.from(UPLOAD_BUCKET).remove([path]).catch(() => {});
      if (error instanceof ProjectError) {
        throw new ProjectError(error.status, `${error.message}${reservation.reservationId ? " Your credits were refunded." : ""}`);
      }
      console.error("[remix/new-character] failed", { message: error instanceof Error ? error.message : String(error) });
      throw new ProjectError(502, `The character could not be made.${reservation.reservationId ? " Your credits were refunded." : ""}`);
    }

    await settleCreditReservation(reservation.reservationId);
    void logFalUsage(NEW_CHARACTER_MODEL, { user_id: userId, feature: "remix_new_character", units: 1 });
    return { reference, charged: reservation.reservationId ? cost : 0 };
  } finally {
    busyUsers.delete(userId);
  }
}
