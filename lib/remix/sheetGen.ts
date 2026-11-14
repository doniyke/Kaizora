// Makes a character or outfit sheet (sheetRules.ts) and puts it in the ad in place
// of the element's previous sheet. A character in an outfit is their own sheet
// edited (only the clothes change), so the face stays theirs. Each picture made is
// charged like one generated picture; refunded on failure.
import { randomUUID } from "node:crypto";
import { fal } from "@fal-ai/client";
import { z } from "zod";
import { logFalUsage } from "@/lib/ai/genUsage";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { getActionCost, refundCreditReservation, reserveCredits, settleCreditReservation } from "@/lib/credits";
import { ProjectError, addReference, deleteReference, loadProject } from "@/lib/remix/projects";
import { MAX_REFERENCES_PER_PROJECT } from "@/lib/remix/projectRules";
import { fetchWithLimit } from "@/lib/remix/safeFetch";
import { expectMedia } from "@/lib/remix/fileSniff";
import { storageFileUrl } from "@/lib/remix/storageUrls";
import { ELEMENT_ACTION_KEY, ELEMENT_EDIT_MODEL, parseElementOutput } from "@/lib/remix/elementGenRules";
import {
  SHEET_ASPECT,
  SHEET_KINDS,
  SHEET_MAX_ANGLES,
  SHEET_MAX_OUTFIT_PICTURES,
  SHEET_RESOLUTION,
  anglesOf,
  buildDressSheetPrompt,
  buildSheetPrompt,
  sheetDna,
  sheetOf,
  type SheetKind,
} from "@/lib/remix/sheetRules";

const UPLOAD_BUCKET = "remix-references";
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

const sheetSchema = z
  .object({
    kind: z.enum(SHEET_KINDS),
    name: z.string().trim().min(1).max(60),
    /** A character only: the outfit (by name, in this ad) they wear on the sheet; null = their own clothes. */
    wears: z.string().trim().min(1).max(60).nullable().optional(),
  })
  .strict();

type Row = { id: string; role: string; position: number; media_type: string; storage_bucket: string; storage_path: string; dna: unknown };

let configured = false;
function ensureConfigured() {
  if (!configured) {
    fal.config({ credentials: process.env.FAL_AI_KEY! });
    configured = true;
  }
}

const busy = new Set<string>();
const urlOf = async (rows: Row[]) => {
  const urls = await Promise.all(rows.map((r) => storageFileUrl(r.storage_bucket, r.storage_path, 600)));
  if (urls.some((u) => !u)) throw new ProjectError(410, "One of the pictures is no longer available.");
  return urls as string[];
};

/** One sheet picture: made, stored, and put in the ad in place of `previous`. */
async function makeSheet(
  userId: string,
  projectId: string,
  o: { kind: SheetKind; name: string; wears: string | null; prompt: string; imageUrls: string[]; previous: Row | null },
) {
  const cost = await getActionCost(ELEMENT_ACTION_KEY);
  const reservation = await reserveCredits(userId, ELEMENT_ACTION_KEY, cost, `Remix ${o.kind} sheet`);
  if (!reservation.success) throw new ProjectError(402, reservation.error);
  const path = `${userId}/${o.kind}-sheet-${randomUUID()}.png`;
  let id: string;
  try {
    ensureConfigured();
    const res = await fal.subscribe(ELEMENT_EDIT_MODEL, {
      input: { prompt: o.prompt, image_urls: o.imageUrls, aspect_ratio: SHEET_ASPECT, resolution: SHEET_RESOLUTION, num_images: 1 } as never,
      logs: false,
    });
    const out = parseElementOutput(res.data);
    if (!out.ok) throw new Error(out.error);
    const { buffer } = await fetchWithLimit(out.url, MAX_IMAGE_BYTES);
    if (!expectMedia(buffer, "image")) throw new Error("The model returned a file that is not an image.");
    const { error } = await supabaseAdmin.storage.from(UPLOAD_BUCKET).upload(path, buffer, { contentType: "image/png", upsert: false });
    if (error) throw new Error(`Upload failed: ${error.message}`);
    // The old sheet goes first, so the new one always fits.
    if (o.previous) await deleteReference(userId, projectId, o.previous.id);
    const reference = await addReference(userId, projectId, { storagePath: path, rightsConfirmed: true, role: o.kind }, { sheet: true });
    const added = (reference as { id?: string } | null)?.id;
    if (!added) throw new Error("The sheet could not be added.");
    id = added;
    // Kaizora made it from pictures it already knows: described here, no analysis needed.
    const { error: dnaError } = await supabaseAdmin.from("remix_references").update({ dna: sheetDna(o.kind, o.name, o.wears), dna_status: "ready", dna_error: null }).eq("id", id);
    if (dnaError) throw new Error(dnaError.message);
  } catch (error) {
    await refundCreditReservation(reservation.reservationId, `remix ${o.kind} sheet failed`);
    await supabaseAdmin.storage.from(UPLOAD_BUCKET).remove([path]).catch(() => {});
    if (error instanceof ProjectError) throw new ProjectError(error.status, `${error.message}${reservation.reservationId ? " Your credits were refunded." : ""}`);
    console.error("[remix/sheet] failed", { kind: o.kind, message: error instanceof Error ? error.message : String(error) });
    throw new ProjectError(502, `The sheet could not be made.${reservation.reservationId ? " Your credits were refunded." : ""}`);
  }
  await settleCreditReservation(reservation.reservationId);
  void logFalUsage(ELEMENT_EDIT_MODEL, { user_id: userId, feature: `remix_${o.kind}_sheet`, units: 1 });
  return { id, charged: reservation.reservationId ? cost : 0 };
}

export async function generateSheet(userId: string, projectId: string, raw: unknown) {
  const parsed = sheetSchema.safeParse(raw ?? {});
  if (!parsed.success) throw new ProjectError(400, "Say which character or outfit the sheet is for.");
  const { kind, name } = parsed.data;
  const wears = kind === "character" ? parsed.data.wears ?? null : null;
  if (busy.has(userId)) throw new ProjectError(429, "A sheet is still being made. Try again when it finishes.");
  busy.add(userId);
  try {
    const load = async () => (await loadProject(userId, projectId)).references as Row[];
    let refs = await load();
    const angles = anglesOf(refs, kind, name).slice(0, SHEET_MAX_ANGLES);
    if (!angles.length) throw new ProjectError(404, `${name} has no pictures in this ad.`);
    // The outfit's own sheet shows the garments alone; a raw outfit photo may show a model that the
    // image model copies instead of the character (seen in testing), so its sheet is used when there is one.
    const outfitRows = wears ? (sheetOf(refs, "clothing", wears) ? [sheetOf(refs, "clothing", wears)!] : anglesOf(refs, "clothing", wears).slice(0, SHEET_MAX_OUTFIT_PICTURES)) : [];
    if (wears && !outfitRows.length) throw new ProjectError(404, `The outfit ${wears} is not in this ad.`);
    let previous = sheetOf(refs, kind, name);
    if (!previous && refs.length >= MAX_REFERENCES_PER_PROJECT) {
      throw new ProjectError(422, `A project can have at most ${MAX_REFERENCES_PER_PROJECT} references. Remove one to make room for the sheet.`);
    }
    let charged = 0;
    const own = (previous?.dna as { wears?: string } | null)?.wears ?? null;
    // Their own clothes: drawn from the angle pictures (also the base for an outfit when there is no sheet yet).
    if (!wears || !previous) {
      const plain = await makeSheet(userId, projectId, { kind, name, wears: null, prompt: buildSheetPrompt(kind, name, angles.length), imageUrls: await urlOf(angles), previous });
      charged += plain.charged;
      if (!wears) return { reference: { id: plain.id }, charged };
      refs = await load();
      previous = sheetOf(refs, kind, name);
    } else if (own && own.toLowerCase() === wears.toLowerCase()) {
      return { reference: { id: previous.id }, charged: 0 };
    }
    // In an outfit: their sheet, edited, only the clothes changed.
    const dressed = await makeSheet(userId, projectId, {
      kind, name, wears,
      prompt: buildDressSheetPrompt(outfitRows.length),
      imageUrls: await urlOf([previous!, ...outfitRows]),
      previous,
    });
    return { reference: { id: dressed.id }, charged: charged + dressed.charged };
  } finally {
    busy.delete(userId);
  }
}
