"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import Dots from "./Dots";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { ROLES_FOR_MEDIA } from "@/lib/remix/projectRules";
import { ELEMENT_VIEWS, VIDEO_CHARACTER_VIEWS } from "@/lib/remix/elementGenRules";
import { VIDEO_REFERENCE_LIMITS } from "@/lib/remix/blueprintRules";
import type { Reference } from "./types";

/** Opens the sheet for one element (detail: the reference id). */
export const OPEN_SHEET_EVENT = "kaizora-open-sheet";

const ROLE_NAMES: Record<string, string> = {
  character: "Person / character",
  product: "Product",
  clothing: "Outfit",
  environment: "Place / background",
  style: "Style / look",
  motion: "Motion to copy",
  music: "Music / sound",
  voice: "Voice",
  other: "Other",
};

// Each kind of element opens its own sheet (Charles 2026-11-10: "why when I
// click the motion edit it takes me to a character edit?").
const SHEET_TITLES: Record<string, string> = {
  character: "Character sheet",
  product: "Product sheet",
  clothing: "Outfit sheet",
  environment: "Place sheet",
  style: "Style sheet",
  motion: "Motion sheet",
};
export const sheetTitle = (role: string) => SHEET_TITLES[role] ?? "Element sheet";

const INTENSITY = [["", "Not set"], ["still", "Still"], ["low", "Gentle"], ["medium", "Medium"], ["high", "Fast / energetic"]] as const;

type Dna = Record<string, unknown> & { name?: string; notes?: string; subject?: string };
type Motion = { camera_movement?: string; subject_movement?: string; pacing?: string; motion_intensity?: string };

/**
 * The element sheet (Charles 2026-11-09: "how is the agent supposed to know
 * what to do with each file?"): for every element, what it is, what it shows
 * and the creator's own direction. A picture gets a name and a description; a
 * clip gets its motion (camera, movement, pacing, energy). The analysis fills
 * it in; the creator corrects it. The agent and the prompt read it.
 */
export default function CharacterSheet({ projectId, references, onSaved }: { projectId: string; references: Reference[]; onSaved: () => void | Promise<void> }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const ref = references.find((r) => r.id === openId) ?? null;

  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id === "string") setOpenId(id);
    };
    window.addEventListener(OPEN_SHEET_EVENT, open);
    return () => window.removeEventListener(OPEN_SHEET_EVENT, open);
  }, []);

  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenId(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId]);

  if (!ref || typeof document === "undefined") return null;
  // Room for new pictures in this project (a video ad takes 9 pictures, 12 files in all).
  const room = Math.min(
    VIDEO_REFERENCE_LIMITS.total - references.length,
    VIDEO_REFERENCE_LIMITS.images - references.filter((r) => r.media_type === "image").length,
  );
  return <SheetBody key={`${ref.id}-${ref.dna_status}`} projectId={projectId} reference={ref} room={room} onClose={() => setOpenId(null)} onSaved={onSaved} />;
}

/** The form itself; it starts from the element's current role and analysis. */
function SheetBody({ projectId, reference: ref, room, onClose, onSaved }: { projectId: string; reference: Reference; room: number; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const dna = (ref.dna ?? null) as (Dna & Motion) | null;
  const ready = ref.dna_status === "ready";
  const [role, setRole] = useState(ref.role);
  const [name, setName] = useState(dna?.name ?? "");
  const [subject, setSubject] = useState(dna?.subject ?? "");
  const [notes, setNotes] = useState(dna?.notes ?? "");
  const [camera, setCamera] = useState(dna?.camera_movement ?? "");
  const [movement, setMovement] = useState(dna?.subject_movement ?? "");
  const [pacing, setPacing] = useState(dna?.pacing ?? "");
  const [intensity, setIntensity] = useState(dna?.motion_intensity ?? "");
  const [busy, setBusy] = useState(false);
  const media = (ref.media_type as keyof typeof ROLES_FOR_MEDIA) ?? "image";
  const roles = ROLES_FOR_MEDIA[media] ?? ROLES_FOR_MEDIA.image;
  // A picture has a name and a description; a clip has its motion. Sound keeps its role only.
  const picture = ref.media_type === "image";
  const clip = ref.media_type === "video";
  // A clip the agent couldn't read can still be described by hand.
  const editable = ready || (clip && ref.dna_status === "failed");
  const reading = ref.dna_status === "pending" || ref.dna_status === "analyzing";

  async function save() {
    setBusy(true);
    try {
      if (role !== ref.role) {
        await remixFetch(`/api/remix/projects/${projectId}/references/${ref.id}`, { method: "PATCH", body: { role } });
      }
      if ((picture || clip) && editable) {
        const next = picture
          ? { ...(dna ?? {}), name: name.trim(), subject: subject.trim(), notes: notes.trim(), edited_by_creator: true }
          : {
              ...(dna ?? {}),
              subject: subject.trim(),
              camera_movement: camera.trim(),
              subject_movement: movement.trim(),
              pacing: pacing.trim(),
              motion_intensity: intensity,
              notes: notes.trim(),
              edited_by_creator: true,
            };
        await remixFetch(`/api/remix/projects/${projectId}/references/${ref.id}`, { method: "PATCH", body: { dna: next } });
      }
      await onSaved();
      onClose();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not save the sheet.");
    } finally {
      setBusy(false);
    }
  }

  // The person in a clip, made into a character with its own sheet (Charles 2026-11-11:
  // "pull the character from the reference video ... all angles").
  const views = VIDEO_CHARACTER_VIEWS.slice(0, Math.max(0, room));
  const [price, setPrice] = useState<number | null>(null);
  const [making, setMaking] = useState<string | null>(null);
  useEffect(() => {
    if (!clip) return;
    let live = true;
    remixFetch<{ credits: number }>(`/api/remix/projects/${projectId}/elements`)
      .then((r) => live && setPrice(r.credits))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [clip, projectId]);
  async function pullCharacter() {
    const description = (subject.trim() || "the main person in this clip").slice(0, 500);
    let firstId: string | null = null;
    try {
      for (const [i, view] of views.entries()) {
        setMaking(`Making picture ${i + 1} of ${views.length}: ${ELEMENT_VIEWS.character[view].label.toLowerCase()}…`);
        const res: { reference?: { id?: string } | null } = await remixFetch(`/api/remix/projects/${projectId}/elements`, {
          body: { kind: "character", description, view, ...(firstId ? { fromReferenceId: firstId } : { fromVideoReferenceId: ref.id }) },
        });
        window.dispatchEvent(new Event("credits-updated"));
        if (!firstId) firstId = res.reference?.id ?? null;
        if (!firstId) break;
      }
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "The character could not be made.");
    } finally {
      setMaking(null);
      await onSaved();
      // Straight to the new character's own sheet, to name it and change anything.
      if (firstId) window.dispatchEvent(new CustomEvent(OPEN_SHEET_EVENT, { detail: firstId }));
    }
  }

  const field = "w-full rounded-lg bg-[#111113] border border-white/10 focus:border-white/25 px-3 py-2 text-[13px] text-white placeholder:text-gray-400 focus:outline-none transition-colors duration-200 disabled:opacity-50";
  const status = reading ? (
    <span className="flex items-center gap-1 text-gray-400"><Dots /> the agent is {clip ? "watching" : "reading"} it</span>
  ) : clip && ref.dna_status === "failed" ? (
    <span className="text-gray-400">the agent couldn&apos;t read this clip; describe it yourself</span>
  ) : null;

  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-title"
        data-sheet={role}
        onClick={(e) => e.stopPropagation()}
        className="kz-rise w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl bg-[#161618] border border-white/10 overflow-hidden"
      >
        <header className="flex items-center gap-2 px-5 h-12 shrink-0 border-b border-white/[0.06]">
          <h3 id="sheet-title" className="text-[14px] font-medium text-white">{sheetTitle(role)}</h3>
          <span className="text-[12px] text-gray-400">· {role === "motion" ? "tells the agent which movement to copy" : "tells the agent exactly what this file is"}</span>
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto p-1 text-gray-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="grid sm:grid-cols-[220px_1fr] gap-5 p-5 overflow-y-auto" data-lenis-prevent>
          <div className="aspect-[3/4] rounded-lg overflow-hidden bg-black self-start">
            {clip && ref.preview_url ? (
              <video src={ref.preview_url} muted controls loop playsInline preload="metadata" className="w-full h-full object-cover" />
            ) : picture && ref.preview_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={ref.preview_url} alt="This element" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full grid place-items-center text-[12px] text-gray-400">Audio file</div>
            )}
          </div>

          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-[12px] text-gray-300">{clip ? "Use this clip as" : "What is it?"}</span>
              <select value={role} onChange={(e) => setRole(e.target.value)} className={field}>
                {roles.map((r) => (
                  <option key={r} value={r}>{ROLE_NAMES[r] ?? r}</option>
                ))}
              </select>
            </label>

            {picture && (
              <>
                <label className="block space-y-1.5">
                  <span className="text-[12px] text-gray-300">Name</span>
                  <input value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} placeholder={role === "product" ? "e.g. Summit coffee bag" : "e.g. Maya"} className={field} />
                </label>
                <label className="block space-y-1.5">
                  <span className="flex items-center gap-2 text-[12px] text-gray-300">What it shows {status}</span>
                  <textarea
                    value={subject}
                    onChange={(e) => setSubject(e.target.value.slice(0, 300))}
                    rows={3}
                    disabled={!ready}
                    placeholder="Filled in by the agent from the picture; change anything it got wrong."
                    className={`${field} resize-none`}
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-[12px] text-gray-300">Your direction <span className="text-gray-400">(optional)</span></span>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value.slice(0, 300))}
                    rows={2}
                    placeholder="e.g. always hold the label towards the camera; keep her red jacket"
                    className={`${field} resize-none`}
                  />
                </label>
              </>
            )}

            {clip && (
              <>
                <label className="block space-y-1.5">
                  <span className="flex items-center gap-2 text-[12px] text-gray-300">What happens in the clip {status}</span>
                  <textarea
                    value={subject}
                    onChange={(e) => setSubject(e.target.value.slice(0, 300))}
                    rows={2}
                    disabled={!editable}
                    placeholder="Filled in by the agent from the clip; change anything it got wrong."
                    className={`${field} resize-none`}
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-[12px] text-gray-300">How the subject moves</span>
                  <textarea
                    value={movement}
                    onChange={(e) => setMovement(e.target.value.slice(0, 300))}
                    rows={2}
                    disabled={!editable}
                    placeholder="e.g. walks towards the camera, turns and smiles"
                    className={`${field} resize-none`}
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-[12px] text-gray-300">Camera movement</span>
                  <input value={camera} onChange={(e) => setCamera(e.target.value.slice(0, 200))} disabled={!editable} placeholder="e.g. slow push-in, handheld follow" className={field} />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1.5">
                    <span className="text-[12px] text-gray-300">Pacing</span>
                    <input value={pacing} onChange={(e) => setPacing(e.target.value.slice(0, 150))} disabled={!editable} placeholder="e.g. quick cuts" className={field} />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[12px] text-gray-300">Energy</span>
                    <select value={intensity} onChange={(e) => setIntensity(e.target.value)} disabled={!editable} className={field}>
                      {INTENSITY.map(([value, text]) => (
                        <option key={value} value={value}>{text}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="block space-y-1.5">
                  <span className="text-[12px] text-gray-300">Your direction <span className="text-gray-400">(optional)</span></span>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value.slice(0, 300))}
                    rows={2}
                    disabled={!editable}
                    placeholder={role === "motion" ? "e.g. copy only the camera move, not the dance" : "e.g. keep her red jacket"}
                    className={`${field} resize-none`}
                  />
                </label>
                <div className="rounded-lg border border-white/10 p-3 space-y-2">
                  <p className="text-[12px] text-gray-300">Character in this clip</p>
                  <p className="text-[11px] leading-relaxed text-gray-400">
                    {views.length > 0
                      ? `Kaizora takes the person from this clip and makes ${views.length === 1 ? "1 clean picture" : `${views.length} clean pictures`} (${views.map((v) => ELEMENT_VIEWS.character[v].label.toLowerCase()).join(", ")}). They are added as a character with its own sheet you can edit.`
                      : "This project is full. Remove an element to make room for the character's pictures."}
                  </p>
                  {making ? (
                    <p className="flex items-center gap-2 text-[12px] text-gray-200" role="status"><Dots /> {making}</p>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void pullCharacter()}
                      disabled={views.length === 0 || busy}
                      className="h-8 px-3 rounded-lg border border-white/15 text-[12px] text-white hover:bg-white/[0.06] disabled:opacity-40 transition-colors duration-200"
                    >
                      Make character sheet from this clip{price !== null && views.length > 0 ? ` · ${price * views.length} credits` : ""}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        <footer className="flex items-center justify-end gap-2 px-5 py-3 shrink-0 border-t border-white/[0.06]">
          <button type="button" onClick={onClose} className="h-9 px-3.5 rounded-lg text-[13px] text-gray-300 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy || ((picture || clip) && !editable && role === ref.role)}
            className="flex items-center gap-2 h-9 px-4 rounded-lg bg-white text-black text-[13px] font-medium hover:bg-gray-200 disabled:opacity-40 transition-colors duration-200"
          >
            {busy && <Dots />} Save sheet
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
