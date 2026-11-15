"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Upload, Trash2, AlertCircle, Music, Check, SlidersHorizontal, Eye, EyeOff } from "lucide-react";
import { useLeftOut } from "./referenceSelection";
import Dots from "./Dots";
import { supabase } from "@/lib/supabaseClient";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { validateImageFile } from "@/lib/imageValidation";
import { MAX_REFERENCES_PER_PROJECT } from "@/lib/remix/projectRules";
import { MAX_PROJECT_PICTURES } from "@/lib/remix/elementLimitRules";
import { modelReferences } from "@/lib/remix/sheetRules";
import type { Reference } from "./types";
import StemsBar from "./StemsBar";
import VoiceCleanBar from "./VoiceCleanBar";
import SfxBar from "./SfxBar";
import DubBar from "./DubBar";
import { CastPicker, SaveToCast } from "./CastPanel";
import { OPEN_SHEET_EVENT, sheetTitle } from "./CharacterSheet";
import { VIDEO_REFERENCE_MAX_SECONDS } from "@/lib/remix/projectRules";
import Hint from "./Hint";
import { compressVideo, worthCompressing } from "@/lib/remix/videoCompress";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
// The same limit the server enforces (lib/remix/projectRules.ts).
const MAX_VIDEO_SECONDS = VIDEO_REFERENCE_MAX_SECONDS;

const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const MAX_AUDIO_SECONDS = 300;

/** Length of a local video or audio file, read in the browser before uploading. */
/** How long the browser gets to read a file's length before the upload goes ahead anyway. */
const LOCAL_LENGTH_TIMEOUT_MS = 8000;

/**
 * The file's length read in the browser: a number, null when the browser can't
 * read it, or "unknown" when it doesn't answer in time (some browsers never load
 * media metadata in a background window). The server measures every file again.
 */
function localMediaSeconds(file: File, kind: "video" | "audio"): Promise<number | null | "unknown"> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement(kind);
    const done = (value: number | null | "unknown") => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => done("unknown"), LOCAL_LENGTH_TIMEOUT_MS);
    v.preload = "metadata";
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : null);
    v.onerror = () => done(null);
    v.src = url;
  });
}

/** Any part of the studio asks to add elements (detail: dropped files, or nothing to open the picker). */
export const ADD_ELEMENTS_EVENT = "kaizora-add-elements";
/** Opens "describe a new character" (made from words alone). */
export const NEW_CHARACTER_EVENT = "kaizora:new-character";
/** Opens the Elements & Characters library (the library, not the file picker). */
export const OPEN_LIBRARY_EVENT = "kaizora-open-library";

const ACCEPT = "image/*,video/mp4,video/quicktime,audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a";
/** How each role reads on a card (the analysis picks the role; nobody chooses it by hand). */
const ROLE_LABELS: Record<string, string> = { clothing: "Outfit", environment: "Place", music: "Music / sound" };

const minutes = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

type Props = {
  projectId: string;
  userId: string;
  references: Reference[];
  onChange: () => Promise<void> | void;
};

export default function ReferenceStack({ projectId, userId, references, onChange }: Props) {
  // Which elements go into the next generation (the same choice as the eye on the prompt bar).
  const selection = useLeftOut(projectId, references.map((r) => r.id));
  const fileInput = useRef<HTMLInputElement>(null);
  // One rights confirmation covers every file picked while it is ticked (saved with each file, as before).
  const rightsKey = `kaizora_remix_rights_${userId}`;
  const [rightsConfirmed, setRightsConfirmed] = useState(() => {
    try {
      return typeof window !== "undefined" && window.localStorage.getItem(rightsKey) === "yes";
    } catch {
      return false;
    }
  });
  function confirmRights(on: boolean) {
    setRightsConfirmed(on);
    try {
      if (on) window.localStorage.setItem(rightsKey, "yes");
      else window.localStorage.removeItem(rightsKey);
    } catch {
      // Storage blocked: the box simply asks again next time.
    }
  }
  // Audio and dubbing tools of one reference, opened on request.
  const [toolsFor, setToolsFor] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(0);
  // A big video being shrunk before upload (0–1), or null.
  const [shrinking, setShrinking] = useState<number | null>(null);
  const [busyRef, setBusyRef] = useState<string | null>(null);
  const full = references.length >= MAX_REFERENCES_PER_PROJECT;
  // Asked once, at the moment of adding: dropped files wait here ("pick" = open the picker after).
  const [asking, setAsking] = useState<File[] | "pick" | null>(null);
  const [askTicked, setAskTicked] = useState(false);

  /** Add files (or open the picker); the rights question comes first when it hasn't been answered. */
  function requestAdd(files?: File[]) {
    if (full) {
      showGlobalToast("error", "This project already has the most elements it can hold.");
      return;
    }
    if (!rightsConfirmed) {
      setAskTicked(false);
      setAsking(files?.length ? files : "pick");
      return;
    }
    if (files?.length) void addFiles(files);
    else fileInput.current?.click();
  }
  const requestRef = useRef(requestAdd);
  useEffect(() => {
    requestRef.current = requestAdd;
  });
  useEffect(() => {
    const onAdd = (e: Event) => requestRef.current((e as CustomEvent<File[] | undefined>).detail);
    window.addEventListener(ADD_ELEMENTS_EVENT, onAdd);
    return () => window.removeEventListener(ADD_ELEMENTS_EVENT, onAdd);
  }, []);
  function confirmAndContinue() {
    const pending = asking;
    confirmRights(true);
    setAsking(null);
    // Same click: the picker may open (browsers allow it inside the user's gesture).
    if (pending === "pick") fileInput.current?.click();
    else if (pending) void addFiles(pending, true);
  }

  /** Why this file can't be a reference (checked in the browser first; the server checks again), or null. */
  async function fileProblem(file: File): Promise<string | null> {
    const isVideo = file.type.startsWith("video/");
    const isAudio = file.type.startsWith("audio/");
    if (!isVideo && !isAudio && !file.type.startsWith("image/")) return "Only image, video and audio references are supported.";
    if (isAudio) {
      if (file.size > MAX_AUDIO_BYTES) return "Audio must be 20MB or smaller.";
      const seconds = await localMediaSeconds(file, "audio");
      if (seconds === null) return "This audio cannot be read.";
      if (seconds !== "unknown" && seconds > MAX_AUDIO_SECONDS) return "Audio references must be 5 minutes or shorter.";
    } else if (isVideo) {
      if (file.size > MAX_VIDEO_BYTES) return "Videos must be 50MB or smaller.";
      const seconds = await localMediaSeconds(file, "video");
      if (seconds === null) return "This video cannot be read.";
      if (seconds !== "unknown" && seconds > MAX_VIDEO_SECONDS) return `Video references must be ${MAX_VIDEO_SECONDS} seconds or shorter.`;
    } else {
      if (file.size > MAX_IMAGE_BYTES) return "Images must be 20MB or smaller.";
      try {
        await validateImageFile(file);
      } catch (err) {
        return err instanceof Error ? err.message : "This image cannot be used.";
      }
    }
    return null;
  }

  /** Uploads one file to the creator's own folder and adds it with its tile's role, rights confirmed above. */
  async function uploadOne(file: File, role: string | null, voiceConsent?: "self" | "written_consent") {
    setUploading((n) => n + 1);
    try {
      const ext = (file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
      const path = `${userId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from("remix-references").upload(path, file, { contentType: file.type });
      if (error) throw new Error(error.message);
      const res = await remixFetch<{ reference?: { id: string } }>(`/api/remix/projects/${projectId}/references`, {
        body: { storagePath: path, rightsConfirmed: true, ...(voiceConsent ? { voiceConsent, role: "voice" } : role ? { role } : {}) },
      });
      await onChange();
      // Every new element gets its character sheet: what it is, its name, the creator's direction.
      if (res.reference?.id && !file.type.startsWith("audio/")) window.dispatchEvent(new CustomEvent(OPEN_SHEET_EVENT, { detail: res.reference.id }));
    } catch (err) {
      showGlobalToast("error", `${file.name}: ${err instanceof Error ? err.message : "Upload failed."}`);
    } finally {
      setUploading((n) => n - 1);
    }
  }

  /**
   * One step: every dropped or picked file uploads now and its analysis picks the
   * role. Audio goes in as music or sound; if the analysis hears speech, its card
   * offers to keep it as a voice (that needs consent, so it is the creator's tap).
   */
  async function addFiles(files: File[], justConfirmed = false) {
    if ((!rightsConfirmed && !justConfirmed) || files.length === 0) return;
    const room = MAX_REFERENCES_PER_PROJECT - references.length;
    if (files.length > room) showGlobalToast("error", `Only ${Math.max(room, 0)} more reference${room === 1 ? "" : "s"} fit in this project; the rest were skipped.`);
    // Pictures stop at what a video can use (elementLimitRules.ts); clips and sounds still go in.
    let pictureRoom = MAX_PROJECT_PICTURES - modelReferences(references).filter((r) => r.media_type === "image").length;
    const fitting = files.slice(0, Math.max(room, 0)).filter((f) => !f.type.startsWith("image/") || pictureRoom-- > 0);
    if (fitting.length < Math.min(files.length, Math.max(room, 0))) {
      showGlobalToast("error", `A video can use up to ${MAX_PROJECT_PICTURES} pictures, so the extra pictures were skipped. Remove one with the bin on its element to add another.`);
    }
    for (const picked of fitting) {
      // Big videos are shrunk first (same size and quality to the eye), so they upload fast.
      let file = picked;
      if (worthCompressing(picked.size, picked.type)) {
        setShrinking(0);
        file = await compressVideo(picked, (p) => setShrinking(p));
        setShrinking(null);
      }
      const problem = await fileProblem(file);
      if (problem) {
        showGlobalToast("error", `${file.name}: ${problem}`);
        continue;
      }
      await uploadOne(file, file.type.startsWith("audio/") ? "music" : null);
    }
  }

  function pickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    void addFiles(files);
  }

  async function act(refId: string, run: () => Promise<unknown>, failMessage: string) {
    setBusyRef(refId);
    try {
      await run();
      await onChange();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : failMessage);
    } finally {
      setBusyRef(null);
    }
  }

  return (
    <section aria-labelledby="refs-heading" className="space-y-3">
      <div className="flex items-center gap-2">
        <h2 id="refs-heading" className="text-[13px] font-semibold text-white">
          Elements &amp; Characters <span className="font-normal text-gray-400">{references.length}/{MAX_REFERENCES_PER_PROJECT}</span>
        </h2>
        <Hint label="Upload limits">Characters (people) and elements (products, outfits, places, styles, clips, music) keep every result consistent. Each file is recognised automatically. Images up to 20MB · videos up to 50MB and 30 s · audio up to 20MB and 5 min.</Hint>
      </div>

      {references.length === 0 && (
        <p className="text-[11px] text-gray-400">Add a character (a person) or an element (a product, outfit, place, style, clip or music). They keep every result consistent.</p>
      )}

      <ul className="grid grid-cols-2 gap-2">
        {references.map((ref, i) => {
          const wide = toolsFor === ref.id || heardSpeech(ref) || ref.dna_status === "failed" || ref.media_type === "audio";
          return (
          <li key={ref.id} className={`group relative overflow-hidden rounded-xl   bg-white/[0.03] ${wide ? "col-span-2" : ""} ${selection.isLeftOut(ref.id) ? "opacity-50" : ""}`}>
            <div className={`relative bg-black ${ref.media_type === "audio" ? "h-16" : "aspect-[4/3]"}`}>
              {ref.media_type !== "audio" && (
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent(OPEN_SHEET_EVENT, { detail: ref.id }))}
                  aria-label={`Open the ${sheetTitle(ref.role).toLowerCase()} of ${(ref.dna as { name?: string } | null)?.name || roleLabel(ref.role)}`}
                  className="absolute inset-0 z-[1]"
                />
              )}
              {ref.media_type === "audio" ? (
                <div className="w-full h-full flex items-center gap-3 px-3 bg-[#1c1c20]" aria-hidden>
                  <Music className="w-6 h-6 text-red-400" />
                </div>
              ) : ref.preview_url && ref.media_type === "video" ? (
                <video src={ref.preview_url} muted preload="metadata" aria-label={`Reference video ${i + 1}`} className="w-full h-full object-cover" />
              ) : ref.preview_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ref.preview_url} alt={`${ref.media_type === "video" ? "Video" : "Image"} ${i + 1}, ${ref.role} reference`} className="w-full h-full object-cover" />
              ) : null}
              {(ref.dna_status === "pending" || ref.dna_status === "analyzing") && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/60" aria-hidden>
                  <Dots size="lg" />
                  <span className="text-[10px] text-gray-200">Reading…</span>
                </div>
              )}
              <div className={`absolute inset-x-0 bottom-0 px-2 py-1.5 ${ref.media_type === "audio" ? "left-12" : "bg-black/75"}`}>
                <p className="text-[11px] font-medium text-white truncate">
                  {(ref.dna as { name?: string } | null)?.name ? `${(ref.dna as { name?: string }).name} · ` : ""}
                  {roleLabel(ref.role)}
                  {ref.duration_seconds ? <span className="text-gray-300"> · {minutes(ref.duration_seconds)}</span> : null}
                  {sourceLabel(ref) && <span className="text-gray-400"> · {sourceLabel(ref)}</span>}
                </p>
              </div>
              {/* Above the card's open-the-sheet layer, so remove and the tools can be clicked (Charles 2026-11-10: "I can't remove it"). */}
              <div className="absolute z-[2] top-1.5 right-1.5 flex gap-1">
                <button
                  type="button"
                  onClick={() => selection.toggle(ref.id)}
                  aria-pressed={!selection.isLeftOut(ref.id)}
                  aria-label={selection.isLeftOut(ref.id) ? `Use ${ref.media_type ?? "image"} ${i + 1} in the next generation` : `Leave ${ref.media_type ?? "image"} ${i + 1} out of the next generation`}
                  title={selection.isLeftOut(ref.id) ? "Left out of the next generation: tap to use it" : "Used in the next generation: tap to leave it out"}
                  className={`p-1.5 rounded-lg hover:text-white ${selection.isLeftOut(ref.id) ? "bg-rose-600 text-white" : "bg-black/70 text-gray-200"}`}
                >
                  {selection.isLeftOut(ref.id) ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
                {ref.media_type === "image" && (
                  <span className="rounded-lg bg-black/70 text-gray-200">
                    <SaveToCast projectId={projectId} referenceId={ref.id} role={ref.role} />
                  </span>
                )}
                {(ref.media_type === "audio" || ref.media_type === "video") && (
                  <button
                    type="button"
                    aria-label={`Audio and dubbing tools for ${ref.media_type} ${i + 1}`}
                    aria-expanded={toolsFor === ref.id}
                    onClick={() => setToolsFor(toolsFor === ref.id ? null : ref.id)}
                    className={`p-1.5 rounded-lg bg-black/70 hover:text-white ${toolsFor === ref.id ? "text-white" : "text-gray-200"}`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${ref.media_type ?? "image"} ${i + 1}`}
                  disabled={busyRef === ref.id}
                  onClick={() =>
                    act(ref.id, () => remixFetch(`/api/remix/projects/${projectId}/references/${ref.id}`, { method: "DELETE" }), "Could not remove it.")
                  }
                  className="p-1.5 rounded-lg bg-black/70 text-gray-200 hover:text-red-400 disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="empty:hidden px-2 py-1.5 space-y-1.5">
              {ref.media_type === "audio" && ref.dna_status === "ready" && <MeasuredLine measured={(ref.dna as { measured?: Measured } | null)?.measured} />}
              {heardSpeech(ref) && (
                <div role="group" aria-label="Keep as a voice" className="space-y-1">
                  <p className="text-[11px] text-gray-200">This sounds like a voice. Keep it as a voice?</p>
                  <div className="flex flex-wrap gap-1">
                    {([["self", "It's my voice"], ["written_consent", "I have their written consent"]] as const).map(([consent, text]) => (
                      <button
                        key={consent}
                        type="button"
                        disabled={busyRef === ref.id}
                        onClick={() =>
                          act(ref.id, () => remixFetch(`/api/remix/projects/${projectId}/references/${ref.id}`, {
                            method: "PATCH", body: { voiceConsent: consent, role: "voice" },
                          }), "Could not keep it as a voice.")
                        }
                        className="px-2 py-1 rounded-lg text-[10px] text-gray-200 disabled:opacity-40"
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {ref.dna_status === "failed" && <DnaStatus reference={ref} />}
              {ref.media_type === "audio" && ref.preview_url && (
                <audio src={ref.preview_url} controls preload="none" className="w-full h-8" aria-label={`Play audio ${i + 1}`} />
              )}
            </div>
            {toolsFor === ref.id && ref.media_type === "audio" && (
              <div className="px-2 pb-2 space-y-2">
                <StemsBar endpoint={`/api/remix/projects/${projectId}/references/${ref.id}/stems`} fileTag={`ref-${ref.id.slice(0, 8)}`} />
                <VoiceCleanBar endpoint={`/api/remix/projects/${projectId}/references/${ref.id}/voice-clean`} fileTag={`ref-${ref.id.slice(0, 8)}`} />
                <SfxBar endpoint={`/api/remix/projects/${projectId}/references/${ref.id}/sfx`} fileTag={`ref-${ref.id.slice(0, 8)}`} />
              </div>
            )}
            {toolsFor === ref.id && (ref.media_type === "audio" || ref.media_type === "video") && (
              <div className="px-2 pb-2">
                <DubBar endpoint={`/api/remix/projects/${projectId}/references/${ref.id}/dub`} fileTag={`ref-${ref.id.slice(0, 8)}`} />
              </div>
            )}
            <div role="status" aria-live="polite" className="sr-only">
              {ref.dna_status === "ready" ? `${roleLabel(ref.role)} ready` : ref.dna_status === "failed" ? "Couldn't read this file" : "Reading this file"}
            </div>
          </li>
          );
        })}
      </ul>

      <button
        type="button"
        disabled={full || shrinking !== null}
        onClick={() => window.dispatchEvent(new CustomEvent(OPEN_LIBRARY_EVENT))}
        onDragOver={(e) => {
          if (full) return;
          e.preventDefault();
          e.stopPropagation();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(false);
          requestAdd(Array.from(e.dataTransfer.files));
        }}
        className={`w-full rounded-xl flex items-center justify-center gap-2 text-xs font-medium text-gray-200 border border-dashed border-white/15 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
          references.length ? "py-3" : "flex-col py-8"
        } ${dragOver ? "bg-rose-500/10 border-rose-400/50" : "bg-white/[0.03] hover:bg-rose-500/[0.06]"}`}
      >
        {uploading > 0 || shrinking !== null ? <Dots size="lg" /> : <Upload className="w-5 h-5" />}
        {full
          ? "Limit reached"
          : shrinking !== null
            ? `Shrinking video for a faster upload… ${Math.round(shrinking * 100)}%`
            : uploading > 0
              ? `Uploading ${uploading}…`
              : "Add elements & characters"}
        {!full && shrinking === null && uploading === 0 && !references.length && (
          <span className="text-[10px] font-normal text-gray-400">or drop photos, videos or audio anywhere</span>
        )}
      </button>
      <CastPicker projectId={projectId} onAdded={onChange} />
      {rightsConfirmed && (
        <p className="flex items-center gap-1.5 text-[10px] text-gray-400">
          <Check className="w-3 h-3 text-emerald-400" aria-hidden />
          <span>Rights confirmed</span>
          <button type="button" onClick={() => confirmRights(false)} className="ml-auto underline hover:text-white">
            Undo
          </button>
        </p>
      )}
      {/* On the page itself: the panel's glass blur would otherwise trap a fixed layer inside it. */}
      {asking !== null && createPortal(
        <div role="dialog" aria-modal="true" aria-labelledby="rights-title" className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4" onClick={() => setAsking(null)}>
          <div className="w-full max-w-sm rounded-3xl bg-[#111116] p-5 space-y-4 ring-1 ring-white/10" onClick={(e) => e.stopPropagation()}>
            <h3 id="rights-title" className="text-sm font-semibold text-white">Before you add files</h3>
            <label className="flex items-start gap-2 text-xs text-gray-300">
              <input type="checkbox" checked={askTicked} onChange={(e) => setAskTicked(e.target.checked)} className="mt-0.5 accent-rose-500" autoFocus />
              I own the files I upload or have the rights (and any needed consent from people shown) to use them.
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAsking(null)} className="px-4 py-2 rounded-full text-xs text-gray-300 hover:text-white">
                Cancel
              </button>
              <button
                type="button"
                disabled={!askTicked}
                onClick={confirmAndContinue}
                className="px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white disabled:opacity-40"
              >
                {asking === "pick" ? "Choose files" : `Add ${asking.length} file${asking.length === 1 ? "" : "s"}`}
              </button>
            </div>
          </div>
        </div>
      , document.body)}
      <input ref={fileInput} type="file" multiple accept={ACCEPT} className="hidden" onChange={pickFiles} />
    </section>
  );
}

// Announced to screen readers as analysis starts, finishes or fails.
function DnaStatus({ reference }: { reference: Reference }) {
  return (
    <div role="status" aria-live="polite">
      <DnaStatusText reference={reference} />
    </div>
  );
}

function DnaStatusText({ reference }: { reference: Reference }) {
  if (reference.dna_status !== "failed") return null;
  return (
    <p className="flex items-start gap-1 text-[10px] text-red-400">
      <AlertCircle className="w-3 h-3 mt-px flex-shrink-0" />
      <span>Couldn&apos;t read this file{reference.dna_error ? `: ${reference.dna_error}` : ""}. Remove it and add it again.</span>
    </p>
  );
}

type Measured = { tempo_bpm: number | null; tempo_alternative_bpm: number | null; key: string | null };

/** Tempo and key measured from the sound (read-only), or "not measured". */
function MeasuredLine({ measured }: { measured?: Measured }) {
  const tempo = measured?.tempo_bpm
    ? `${measured.tempo_bpm} BPM${measured.tempo_alternative_bpm ? ` (or ${measured.tempo_alternative_bpm})` : ""}`
    : "tempo not measured";
  return (
    <p className="text-[10px] text-gray-400 truncate" title="Measured from the sound">
      {tempo} · {measured?.key ?? "key not measured"}
    </p>
  );
}

/** Speech the analysis heard in an audio file nobody has marked as a voice yet. */
function heardSpeech(ref: Reference): boolean {
  return (
    ref.media_type === "audio" &&
    ref.dna_status === "ready" &&
    ref.role !== "voice" &&
    !ref.voice_consent &&
    (ref.dna as { kind?: string } | null)?.kind === "speech"
  );
}

/** Where a reference came from when it isn't the creator's own upload (§5: sources told apart). */
function sourceLabel(ref: Reference): string | null {
  if (ref.ownership === "owned") return "your asset";
  if (ref.ownership === "licensed") return "licensed";
  if (ref.storage_bucket === "agency-library") return "agency library";
  if (ref.storage_bucket === "decision-layer-temp") return "decision layer";
  return null;
}

const roleLabel = (role: string) => ROLE_LABELS[role] ?? role.charAt(0).toUpperCase() + role.slice(1).replace(/_/g, " ");
