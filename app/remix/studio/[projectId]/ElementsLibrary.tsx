"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, Plus, Search, Sparkles, User, Package, Shirt, MapPin, Palette, Upload, Trash2, Check, ArrowLeft, ImagePlus, AlertCircle, RotateCcw, Pencil, BookmarkPlus, Film, LayoutPanelLeft } from "lucide-react";
import Dots from "./Dots";
import { supabase } from "@/lib/supabaseClient";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import { validateImageFile } from "@/lib/imageValidation";
import { MAX_REFERENCES_PER_PROJECT } from "@/lib/remix/projectRules";
import { VIDEO_REFERENCE_LIMITS } from "@/lib/remix/blueprintRules";
import { MAX_SUBJECT_FILES } from "@/lib/remix/savedSubjectRules";
import { ELEMENT_DESCRIPTION_MAX, ELEMENT_VIEWS } from "@/lib/remix/elementGenRules";
import { LengthNote } from "./LengthNote";
import { isSheet } from "@/lib/remix/sheetRules";
import { ADD_ELEMENTS_EVENT, NEW_CHARACTER_EVENT, OPEN_LIBRARY_EVENT } from "./ReferenceStack";
import { CHARACTER_FROM_CLIP_EVENT, OPEN_SHEET_EVENT } from "./CharacterSheet";
import type { SavedSubject } from "./CastPanel";
import type { Reference } from "./types";

/**
 * Elements & Characters (Charles 2026-11-10: "if I click on elements and
 * characters and it just takes me to downloads, that's not good enough"):
 * a real library, the way leading AI video tools do it. Saved characters,
 * products, outfits, places and styles, each built from a few guided photos,
 * named, read by the agent, and added to any ad in one click.
 */

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

type Kind = "character" | "product" | "clothing" | "environment" | "style";

const labels = (k: Kind) => ELEMENT_VIEWS[k].map((v) => v.label);
/** What each kind is, and which photos make the agent get it right (shown as the slots to fill). */
const KINDS: Record<Kind, { label: string; plural: string; icon: typeof User; blurb: string; slots: string[]; tip: string; placeholder: string; describe: string }> = {
  character: {
    label: "Character", plural: "Characters", icon: User, blurb: "A person who appears in your ads",
    slots: labels("character"),
    tip: "Clear, well-lit face with nothing covering it. Same person in every photo, plain background works best.",
    placeholder: "e.g. Maya",
    describe: "e.g. a woman in her 30s, short curly hair, denim jacket, warm smile",
  },
  product: {
    label: "Product", plural: "Products", icon: Package, blurb: "Something you sell, kept exactly the same",
    slots: labels("product"),
    tip: "Sharp photos where the label and logo are readable. The agent keeps the shape, colours and text exact.",
    placeholder: "e.g. Summit coffee bag",
    describe: "e.g. a matte black coffee bag with a gold mountain logo and the word SUMMIT",
  },
  clothing: {
    label: "Outfit", plural: "Outfits", icon: Shirt, blurb: "Clothes your characters wear",
    slots: labels("clothing"),
    tip: "Flat-lay or worn, in good light. Show the details you want kept (prints, buttons, logos).",
    placeholder: "e.g. Red summer jacket",
    describe: "e.g. an oversized red summer jacket with white piping",
  },
  environment: {
    label: "Place", plural: "Places", icon: MapPin, blurb: "A location or background",
    slots: labels("environment"),
    tip: "Wide, steady shots of the space without people in front. Same time of day keeps the light consistent.",
    placeholder: "e.g. Our café",
    describe: "e.g. a cosy café with wooden tables, plants and morning sun",
  },
  style: {
    label: "Style", plural: "Styles", icon: Palette, blurb: "A look, colour grade or mood to copy",
    slots: labels("style"),
    tip: "Pictures that share the look you want: colours, lighting and mood. They don't need the same subject.",
    placeholder: "e.g. Warm film look",
    describe: "e.g. warm 35mm film look, soft grain, golden tones",
  },
};
const KIND_ORDER: Kind[] = ["character", "product", "clothing", "environment", "style"];
const kindOf = (k: string): Kind | null => (KIND_ORDER as string[]).includes(k) ? (k as Kind) : null;

type Props = { projectId: string; userId: string; references: Reference[]; onChange: () => Promise<void> | void };

export default function ElementsLibrary(props: Props) {
  const [open, setOpen] = useState(false);
  // A clip whose person becomes a character (from the motion sheet's button).
  const [clipId, setClipId] = useState<string | null>(null);
  useEffect(() => {
    const show = () => { setClipId(null); setOpen(true); };
    const fromClip = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id === "string") { setClipId(id); setOpen(true); }
    };
    window.addEventListener(OPEN_LIBRARY_EVENT, show);
    window.addEventListener(CHARACTER_FROM_CLIP_EVENT, fromClip);
    return () => {
      window.removeEventListener(OPEN_LIBRARY_EVENT, show);
      window.removeEventListener(CHARACTER_FROM_CLIP_EVENT, fromClip);
    };
  }, []);
  if (!open || typeof document === "undefined") return null;
  return <LibraryDialog key={clipId ?? "library"} {...props} startClipId={clipId} onClose={() => { setOpen(false); setClipId(null); }} />;
}

function LibraryDialog({ projectId, userId, references, onChange, onClose, startClipId = null }: Props & { onClose: () => void; startClipId?: string | null }) {
  const [subjects, setSubjects] = useState<SavedSubject[] | null>(null);
  const [tab, setTab] = useState<"all" | Kind>("all");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<Kind | "choose" | null>(startClipId ? "character" : null);
  // The clip a new character is taken from (Charles 2026-11-12: "generate all the character angles from the clip").
  const [fromClip, setFromClip] = useState<string | null>(startClipId);
  const clipRef = creating === "character" && fromClip ? references.find((r) => r.id === fromClip && r.media_type === "video") ?? null : null;
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(() => {
    remixFetch<{ subjects: SavedSubject[] }>("/api/remix/subjects")
      .then((r) => setSubjects(r.subjects))
      .catch(() => setSubjects([]));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The character sheet opened from here closes first.
      if (e.key === "Escape" && !document.querySelector('[aria-labelledby="sheet-title"]')) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (subjects ?? []).filter((s) => (tab === "all" || s.kind === tab) && (!q || s.name.toLowerCase().includes(q)));
  }, [subjects, tab, query]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const s of subjects ?? []) c[s.kind] = (c[s.kind] ?? 0) + 1;
    return c;
  }, [subjects]);

  const room = MAX_REFERENCES_PER_PROJECT - references.length;

  async function addToAd(s: SavedSubject) {
    setBusy(s.id);
    try {
      const res = await remixFetch<{ added: number; name: string }>(`/api/remix/projects/${projectId}/subjects`, { body: { subjectId: s.id } });
      showGlobalToast("success", `${res.name} is in this ad.`);
      await onChange();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not add it.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(s: SavedSubject) {
    setBusy(s.id);
    try {
      await remixFetch(`/api/remix/subjects/${s.id}`, { method: "DELETE" });
      showGlobalToast("success", `Deleted ${s.name} from your library. Ads that used it keep their photos.`);
      setConfirming(null);
      load();
      window.dispatchEvent(new Event("kaizora:cast-changed"));
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not delete it.");
    } finally {
      setBusy(null);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/75 p-3 sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-title"
        data-elements-library
        onClick={(e) => e.stopPropagation()}
        className="kz-rise flex flex-col w-full max-w-5xl h-[min(88vh,820px)] rounded-2xl bg-[#131315] border border-white/10 overflow-hidden"
      >
        <header className="flex items-center gap-3 px-5 h-14 flex-shrink-0 border-b border-white/[0.06]">
          {creating && (
            <button type="button" onClick={() => { setCreating(creating === "choose" || clipRef ? null : "choose"); setFromClip(null); }} aria-label="Back" className="p-1 -ml-1 text-gray-400 hover:text-white">
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <h2 id="library-title" className="text-[15px] font-medium text-white">
            {creating === "choose" ? "Create new" : clipRef ? "Character from clip" : creating ? `New ${KINDS[creating].label.toLowerCase()}` : "Elements & Characters"}
          </h2>
          {!creating && <span className="hidden sm:inline text-[12px] text-gray-400">· saved once, used in every ad, kept the same in every shot</span>}
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto p-1 text-gray-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </header>

        {creating === "choose" ? (
          <ChooseKind onPick={setCreating} />
        ) : creating ? (
          <CreateElement
            key={`${creating}-${clipRef?.id ?? ""}`}
            kind={creating}
            fromClip={clipRef}
            projectId={projectId}
            userId={userId}
            references={references}
            room={room}
            onChange={onChange}
            onDone={() => { setCreating(null); setFromClip(null); setTab("all"); load(); window.dispatchEvent(new Event("kaizora:cast-changed")); }}
          />
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto" data-lenis-prevent>
            <InThisAd references={references} />


            <section aria-label="Your library" className="px-5 pb-6">
              <div className="sticky top-0 z-10 -mx-5 px-5 pt-4 pb-3 bg-[#131315] flex flex-wrap items-center gap-2">
                <div role="tablist" aria-label="Filter by type" className="flex flex-wrap gap-1">
                  {(["all", ...KIND_ORDER] as const).map((k) => (
                    <button
                      key={k}
                      role="tab"
                      type="button"
                      aria-selected={tab === k}
                      onClick={() => setTab(k)}
                      className={`h-8 px-3 rounded-lg text-[12px] transition-colors duration-200 ${tab === k ? "bg-white text-black font-medium" : "text-gray-300 hover:text-white hover:bg-white/[0.06]"}`}
                    >
                      {k === "all" ? "All" : KINDS[k].plural}
                      {k !== "all" && counts[k] ? <span className="ml-1 tabular-nums opacity-60">{counts[k]}</span> : null}
                    </button>
                  ))}
                </div>
                <label className="relative ml-auto">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" aria-hidden />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search"
                    aria-label="Search your library"
                    className="h-8 w-40 rounded-lg bg-[#1a1a1d] border border-white/10 focus:border-white/25 pl-8 pr-2 text-[12px] text-white placeholder:text-gray-400 focus:outline-none"
                  />
                </label>
              </div>

              {/* The tab's own kind in this ad, ready to edit or save (Charles 2026-11-12: "When I click on characters,
                  products, outfits, places, styles, the elements should be there as well so that I can edit if needed"). */}
              {tab !== "all" && (
                <AdElementsOfKind kind={tab} projectId={projectId} references={references} onSaved={() => { load(); window.dispatchEvent(new Event("kaizora:cast-changed")); }} />
              )}
              <p className="mb-2 text-[11px] uppercase tracking-wider text-gray-400">Your library{tab !== "all" ? ` · ${KINDS[tab].plural.toLowerCase()}` : ""}</p>
              <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <li>
                  <button
                    type="button"
                    onClick={() => setCreating(tab === "all" ? "choose" : tab)}
                    className="group flex flex-col items-center justify-center gap-2 w-full aspect-[3/4] rounded-xl border border-dashed border-white/15 bg-white/[0.02] hover:border-rose-400/60 hover:bg-rose-500/[0.05] transition-colors duration-200"
                  >
                    <span className="grid place-items-center w-10 h-10 rounded-full bg-rose-600 text-white"><Plus className="w-5 h-5" aria-hidden /></span>
                    <span className="text-[13px] font-medium text-white">Create new</span>
                    <span className="px-3 text-center text-[11px] text-gray-400">{tab === "all" ? "Character, product, outfit, place or style" : KINDS[tab].blurb}</span>
                  </button>
                </li>
                {/* A character taken from a clip in this ad (Charles 2026-11-12: "I don't see where I can build the character sheet from the reference video"). */}
                {(tab === "all" || tab === "character") && references.filter((r) => r.media_type === "video").map((clip) => (
                  <li key={`clip-${clip.id}`}>
                    <button
                      type="button"
                      onClick={() => { setFromClip(clip.id); setCreating("character"); }}
                      className="group relative flex w-full aspect-[3/4] flex-col justify-end overflow-hidden rounded-xl border border-dashed border-white/15 bg-black text-left hover:border-rose-400/60 transition-colors duration-200"
                    >
                      {clip.preview_url && <video src={clip.preview_url} muted preload="metadata" className="absolute inset-0 w-full h-full object-cover opacity-60" />}
                      <span className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/95 to-transparent" aria-hidden />
                      <span className="relative p-2.5">
                        <span className="flex items-center gap-1.5 text-[13px] font-medium text-white"><Film className="w-3.5 h-3.5" aria-hidden /> Character from clip</span>
                        <span className="block text-[11px] text-gray-300">Makes the person in this clip into a character with all angles</span>
                      </span>
                    </button>
                  </li>
                ))}
                {subjects === null && (
                  <li className="col-span-full grid place-items-center py-10"><Dots size="lg" /></li>
                )}
                {shown.map((s) => {
                  const k = kindOf(s.kind);
                  const Icon = k ? KINDS[k].icon : ImagePlus;
                  return (
                    <li key={s.id} className="group relative">
                      <div className="relative aspect-[3/4] rounded-xl overflow-hidden bg-[#1a1a1d] border border-white/[0.06] group-hover:border-white/20 transition-colors duration-200">
                        {s.thumbnail_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={s.thumbnail_url} alt="" className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
                        ) : (
                          <span className="absolute inset-0 grid place-items-center pb-10 text-gray-400"><Icon className="w-8 h-8" aria-hidden /></span>
                        )}
                        <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/90 to-transparent" aria-hidden />
                        <div className="absolute inset-x-0 bottom-0 p-2.5">
                          <p className="text-[13px] font-medium text-white truncate">{s.name}</p>
                          <p className="flex items-center gap-1 text-[11px] text-gray-300">
                            <Icon className="w-3 h-3" aria-hidden /> {k ? KINDS[k].label : "Other"} · {s.photos} photo{s.photos === 1 ? "" : "s"}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setConfirming(s.id)}
                          aria-label={`Delete ${s.name} from your library`}
                          title="Delete from your library"
                          className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/70 text-gray-200 hover:text-red-400 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        {confirming === s.id && (
                          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/85 p-3 text-center">
                            <p className="text-[12px] text-white">Delete {s.name}?</p>
                            <div className="flex gap-2">
                              <button type="button" onClick={() => void remove(s)} disabled={busy !== null} className="h-7 px-3 rounded-lg bg-red-600 text-[12px] text-white disabled:opacity-50">Delete</button>
                              <button type="button" onClick={() => setConfirming(null)} className="h-7 px-3 rounded-lg text-[12px] text-gray-300 hover:text-white">Keep</button>
                            </div>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void addToAd(s)}
                        disabled={busy !== null || s.photos > room}
                        title={s.photos > room ? "This ad has no room for more photos" : undefined}
                        className="mt-2 flex items-center justify-center gap-1.5 w-full h-8 rounded-lg bg-white/[0.06] hover:bg-white hover:text-black text-[12px] font-medium text-white transition-colors duration-200 disabled:opacity-40 disabled:hover:bg-white/[0.06] disabled:hover:text-white"
                      >
                        {busy === s.id ? <Dots /> : <><Plus className="w-3.5 h-3.5" aria-hidden /> Use in this ad</>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {subjects !== null && shown.length === 0 && (
                <p className="mt-4 text-[12px] text-gray-400">
                  {query ? "Nothing matches that name." : tab === "all" ? "Your library is empty. Create your first character or product: it's saved for every ad." : `No ${KINDS[tab].plural.toLowerCase()} saved in your library yet.`}
                </p>
              )}

              <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-4 text-[12px] text-gray-400">
                Need a video clip, music or a voice instead?
                <button
                  type="button"
                  onClick={() => { onClose(); window.dispatchEvent(new CustomEvent(NEW_CHARACTER_EVENT)); }}
                  className="flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-white/10 text-gray-200 hover:text-white hover:border-white/25"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden /> Describe a character
                </button>
                <button
                  type="button"
                  onClick={() => { onClose(); window.dispatchEvent(new CustomEvent(ADD_ELEMENTS_EVENT)); }}
                  className="flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-white/10 text-gray-200 hover:text-white hover:border-white/25"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden /> Upload any file
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** What this ad already uses, with what the agent made of each one (click to see or correct its sheet). */
function InThisAd({ references }: { references: Reference[] }) {
  if (references.length === 0) return null;
  return (
    <section aria-label="In this ad" className="px-5 pt-4">
      <p className="mb-2 text-[11px] uppercase tracking-wider text-gray-400" title="Every picture counts, including each angle of a character, product or outfit">
        In this ad · {references.filter((r) => r.media_type === "image").length} pictures, {references.filter((r) => r.media_type === "video").length} clips, {references.filter((r) => r.media_type === "audio").length} sounds
        <span className="normal-case tracking-normal text-gray-400"> · a video uses up to {VIDEO_REFERENCE_LIMITS.images} pictures, {VIDEO_REFERENCE_LIMITS.videos} clips and {VIDEO_REFERENCE_LIMITS.audios} sounds ({VIDEO_REFERENCE_LIMITS.total} in all); a picture up to {MAX_REFERENCES_PER_PROJECT}. Each angle counts as one.</span>
      </p>
      <ul className="flex gap-2 overflow-x-auto pb-3">
        {references.map((r) => {
          const dna = r.dna as { name?: string; subject?: string; quality?: string } | null;
          const reading = r.dna_status === "pending" || r.dna_status === "analyzing";
          const role = kindOf(r.role) ? KINDS[r.role as Kind].label : r.role.charAt(0).toUpperCase() + r.role.slice(1);
          return (
            <li key={r.id} className="flex-shrink-0 w-56">
              <button
                type="button"
                onClick={() => r.media_type !== "audio" && window.dispatchEvent(new CustomEvent(OPEN_SHEET_EVENT, { detail: r.id }))}
                title={dna?.subject || undefined}
                className="flex w-full items-center gap-2.5 rounded-xl border border-white/[0.06] bg-[#18181b] p-2 text-left hover:border-white/20 transition-colors duration-200"
              >
                <span className="relative w-11 h-11 flex-shrink-0 overflow-hidden rounded-lg bg-black">
                  {r.preview_url && r.media_type === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.preview_url} alt="" className="w-full h-full object-cover" />
                  ) : r.preview_url && r.media_type === "video" ? (
                    <video src={r.preview_url} muted preload="metadata" className="w-full h-full object-cover" />
                  ) : null}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[12px] font-medium text-white">{dna?.name || role}</span>
                  <span className="flex items-center gap-1 text-[11px] text-gray-400">
                    {reading ? <><Dots /> Agent is reading it</> : r.dna_status === "failed" ? <><AlertCircle className="w-3 h-3 text-red-400" aria-hidden /> Couldn&apos;t read it</> : <><Check className="w-3 h-3 text-emerald-400" aria-hidden /> {role} · understood</>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * One kind's elements in this ad (pictures of the same named element shown as one), each opened in
 * its sheet to edit, or saved to the library when it isn't there yet.
 */
function AdElementsOfKind({ kind, projectId, references, onSaved }: { kind: Kind; projectId: string; references: Reference[]; onSaved: () => void }) {
  const [saving, setSaving] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [sheeting, setSheeting] = useState<string | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  useEffect(() => {
    remixFetch<{ credits: number }>(`/api/remix/projects/${projectId}/elements`).then((r) => setPrice(r.credits)).catch(() => setPrice(null));
  }, [projectId]);
  const sheetKind = kind === "character" || kind === "clothing";
  // The outfits in this ad, by name: what a character can be put in (Charles 2026-11-12: "dictate which character and what they're supposed to be wearing").
  const outfits = useMemo(
    () => [...new Set(references.filter((r) => r.role === "clothing").map((r) => ((r.dna as { name?: string } | null)?.name ?? "").trim()).filter(Boolean))],
    [references],
  );

  /** The element's sheet, a character optionally in an outfit; replaces its old sheet. */
  async function makeSheet(name: string, wears?: string | null) {
    setSheeting(name);
    try {
      await remixFetch(`/api/remix/projects/${projectId}/sheets`, { body: { kind, name, ...(kind === "character" ? { wears: wears || null } : {}) } });
      window.dispatchEvent(new Event("credits-updated"));
      showGlobalToast("success", wears ? `${name} is now wearing ${wears}.` : `${name}'s sheet is ready.`);
      onSaved();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "The sheet could not be made.");
    } finally {
      setSheeting(null);
    }
  }
  const groups = useMemo(() => {
    const map = new Map<string, Reference[]>();
    for (const r of references) {
      if (r.role !== kind || r.media_type !== "image") continue;
      const name = ((r.dna as { name?: string } | null)?.name ?? "").trim();
      const key = name ? `name:${name.toLowerCase()}` : `id:${r.id}`;
      map.set(key, [...(map.get(key) ?? []), r]);
    }
    return [...map.values()];
  }, [references, kind]);
  const spec = KINDS[kind];
  const Icon = spec.icon;

  async function save(group: Reference[]) {
    const first = group[0];
    const name = ((first.dna as { name?: string } | null)?.name ?? "").trim() || `${spec.label} ${references.filter((r) => r.role === kind).indexOf(first) + 1}`;
    setSaving(first.id);
    try {
      const ordered = [...group.filter((r) => isSheet(r as never)), ...group.filter((r) => !isSheet(r as never))];
      await remixFetch("/api/remix/subjects", { body: { projectId, referenceIds: ordered.map((r) => r.id), name, kind } });
      showGlobalToast("success", `${name} is saved to your library.`);
      onSaved();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not save it to your library.");
    } finally {
      setSaving(null);
    }
  }

  /** Takes every picture of this element out of the ad (the library keeps its own copy). */
  async function removeFromAd(group: Reference[]) {
    setRemoving(group[0].id);
    try {
      for (const r of group) await remixFetch(`/api/remix/projects/${projectId}/references/${r.id}`, { method: "DELETE" });
      showGlobalToast("success", "Removed from this ad.");
      setAsking(null);
      onSaved();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not remove it.");
    } finally {
      setRemoving(null);
    }
  }

  return (
    <section aria-label={`${spec.plural} in this ad`} className="pb-6">
      <p className="mb-2 text-[11px] uppercase tracking-wider text-gray-400">{spec.plural} in this ad · {groups.length}</p>
      {groups.length === 0 ? (
        <p className="text-[12px] text-gray-400">No {spec.plural.toLowerCase()} in this ad yet. Create one below, or use one from your library.</p>
      ) : (
        <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {groups.map((group) => {
            const sheet = group.find((r) => isSheet(r as never)) ?? null;
            const pictures = group.filter((r) => r !== sheet);
            const first = pictures[0] ?? group[0];
            const shown = sheet ?? first;
            const dna = first.dna as { name?: string; subject?: string } | null;
            const name = (dna?.name ?? "").trim();
            const wearing = ((sheet?.dna as { wears?: string } | null)?.wears ?? "").trim();
            return (
              <li key={first.id} className="group">
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent(OPEN_SHEET_EVENT, { detail: first.id }))}
                  title={dna?.subject || undefined}
                  className="relative block w-full aspect-[3/4] overflow-hidden rounded-xl bg-[#1a1a1d] border border-white/[0.06] group-hover:border-white/20 transition-colors duration-200"
                >
                  {shown.preview_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={shown.preview_url} alt="" className={`absolute inset-0 w-full h-full object-cover ${sheet ? "object-top" : ""}`} />
                  ) : (
                    <span className="absolute inset-0 grid place-items-center text-gray-400"><Icon className="w-8 h-8" aria-hidden /></span>
                  )}
                  <span className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/90 to-transparent" aria-hidden />
                  <span className="absolute inset-x-0 bottom-0 p-2.5 text-left">
                    <span className="block text-[13px] font-medium text-white truncate">{dna?.name || spec.label}</span>
                    <span className="flex items-center gap-1 text-[11px] text-gray-300"><Icon className="w-3 h-3" aria-hidden /> {pictures.length} picture{pictures.length === 1 ? "" : "s"}{sheet ? " + sheet" : ""} · in this ad</span>
                  </span>
                </button>
                <div className="mt-2 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent(OPEN_SHEET_EVENT, { detail: first.id }))}
                    className="flex flex-1 items-center justify-center gap-1.5 h-8 rounded-lg bg-white/[0.06] hover:bg-white hover:text-black text-[12px] font-medium text-white transition-colors duration-200"
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void save(group)}
                    disabled={saving !== null}
                    aria-label="Save to your library"
                    title="Save to your library, to use in other ads"
                    className="grid place-items-center w-8 h-8 rounded-lg border border-white/10 text-gray-200 hover:text-white hover:border-white/25 disabled:opacity-40"
                  >
                    {saving === first.id ? <Dots /> : <BookmarkPlus className="w-3.5 h-3.5" aria-hidden />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAsking(first.id)}
                    disabled={removing !== null}
                    aria-label={`Remove ${dna?.name || spec.label} from this ad`}
                    title="Remove from this ad"
                    className="grid place-items-center w-8 h-8 rounded-lg border border-white/10 text-gray-200 hover:text-red-300 hover:border-red-400/40 disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden />
                  </button>
                </div>
                {sheetKind && (
                  name ? (
                    <div className="mt-1.5 space-y-1.5">
                      {kind === "character" && outfits.length > 0 && (
                        <label className="flex items-center gap-1.5 text-[11px] text-gray-300">
                          <Shirt className="w-3.5 h-3.5 flex-shrink-0 text-gray-400" aria-hidden />
                          <span className="flex-shrink-0">Wearing</span>
                          <select
                            value={wearing}
                            onChange={(e) => void makeSheet(name, e.target.value || null)}
                            disabled={sheeting !== null}
                            aria-label={`What ${name} wears`}
                            className="min-w-0 flex-1 h-7 rounded-md bg-[#1a1a1d] border border-white/10 px-1.5 text-[11px] text-white disabled:opacity-50"
                          >
                            <option value="">Own clothes</option>
                            {outfits.map((o) => <option key={o} value={o}>{o}</option>)}
                          </select>
                        </label>
                      )}
                      {sheeting === name ? (
                        <p className="flex items-center gap-1.5 text-[11px] text-gray-300" role="status"><Dots /> Making the sheet…</p>
                      ) : !sheet ? (
                        <button
                          type="button"
                          onClick={() => void makeSheet(name, null)}
                          disabled={sheeting !== null}
                          className="flex w-full items-center justify-center gap-1.5 h-7 rounded-lg border border-white/10 text-[11px] text-gray-200 hover:text-white hover:border-white/25 disabled:opacity-40"
                        >
                          <LayoutPanelLeft className="w-3.5 h-3.5" aria-hidden /> Make sheet{price ? ` · ${price} cr` : ""}
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <p className="mt-1.5 text-[11px] text-gray-400">Name it (Edit) to make its sheet.</p>
                  )
                )}
                {asking === first.id && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-black/60 px-2 py-1.5">
                    <span className="text-[11px] text-white">Remove {group.length} picture{group.length === 1 ? "" : "s"}?</span>
                    <span className="flex gap-1">
                      <button type="button" onClick={() => void removeFromAd(group)} disabled={removing !== null} className="h-6 px-2 rounded bg-red-600 text-[11px] text-white disabled:opacity-50">
                        {removing === first.id ? <Dots /> : "Remove"}
                      </button>
                      <button type="button" onClick={() => setAsking(null)} className="h-6 px-2 rounded text-[11px] text-gray-300 hover:text-white">Keep</button>
                    </span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ChooseKind({ onPick }: { onPick: (k: Kind) => void }) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5" data-lenis-prevent>
      <p className="mb-4 text-[13px] text-gray-300">What do you want the agent to remember?</p>
      <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {KIND_ORDER.map((k) => {
          const Icon = KINDS[k].icon;
          return (
            <li key={k}>
              <button
                type="button"
                onClick={() => onPick(k)}
                className="flex h-full w-full flex-col gap-3 rounded-xl border border-white/[0.08] bg-[#18181b] p-4 text-left hover:border-rose-400/60 hover:bg-rose-500/[0.05] transition-colors duration-200"
              >
                <span className="grid place-items-center w-9 h-9 rounded-lg bg-white/[0.06] text-white"><Icon className="w-4 h-4" aria-hidden /></span>
                <span>
                  <span className="block text-[14px] font-medium text-white">{KINDS[k].label}</span>
                  <span className="mt-1 block text-[12px] text-gray-400">{KINDS[k].blurb}</span>
                </span>
                <span className="mt-auto text-[11px] text-gray-400">Generate or upload · {KINDS[k].slots.length} angles</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type Slot = { file: File; url: string } | null;

/**
 * Guided creation: the photos each kind needs, a name, the rights tick, then
 * the agent reads every photo and the result is saved to the library (and is
 * already in this ad).
 */
function CreateElement({ kind, projectId, userId, references, room, onChange, onDone, fromClip = null }: {
  kind: Kind; projectId: string; userId: string; references: Reference[]; room: number; fromClip?: Reference | null;
  onChange: () => Promise<void> | void; onDone: () => void;
}) {
  const spec = KINDS[kind];
  const slotCount = Math.min(spec.slots.length, MAX_SUBJECT_FILES);
  const [slots, setSlots] = useState<Slot[]>(() => Array(slotCount).fill(null));
  const [name, setName] = useState("");
  const rightsKey = `kaizora_remix_rights_${userId}`;
  const [rights, setRights] = useState(() => {
    try { return window.localStorage.getItem(rightsKey) === "yes"; } catch { return false; }
  });
  // Charles 2026-11-10: "Should be generate or upload."
  const [mode, setMode] = useState<"generate" | "upload">("generate");
  // From a clip: who to take is optional; the clip's own description is the starting point.
  const [description, setDescription] = useState(() => (fromClip ? String((fromClip.dna as { subject?: string } | null)?.subject ?? "").slice(0, ELEMENT_DESCRIPTION_MAX) : ""));
  // A character built from one uploaded photo (Charles 2026-11-12: "upload an image and the agent builds that character").
  const onePhoto = kind === "character";
  const fromPhoto = useRef<string | null>(null);
  const desc = () =>
    description.trim().length >= 5 ? description.trim() : fromClip ? "the main person in this clip" : fromPhoto.current ? "the person in the reference photo" : description.trim();
  // Where the first picture comes from: the clip's frames, or the description.
  const firstFrom = fromClip ? { fromVideoReferenceId: fromClip.id } : {};
  const [price, setPrice] = useState<number | null>(null);
  useEffect(() => {
    remixFetch<{ credits: number }>(`/api/remix/projects/${projectId}/elements`).then((r) => setPrice(r.credits)).catch(() => setPrice(null));
  }, [projectId]);
  const [phase, setPhase] = useState<"edit" | "generating" | "uploading" | "reading" | "review" | "sheet" | "saving">("edit");
  // Characters and outfits get a sheet: every view in one picture (Charles 2026-11-12).
  const sheetKind = kind === "character" || kind === "clothing";
  const [createdIds, setCreatedIds] = useState<string[]>([]);
  // Which angle each generated picture shows, and the one being redone or removed.
  const [viewOf, setViewOf] = useState<Record<string, number>>({});
  const [working, setWorking] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const target = useRef(0);
  const saved = useRef(false);

  useEffect(() => () => slots.forEach((s) => s && URL.revokeObjectURL(s.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const filled = slots.filter(Boolean) as NonNullable<Slot>[];
  const canCreate = phase === "edit" && filled.length > 0 && name.trim().length > 0 && rights && filled.length <= room;
  const tooLong = description.trim().length > ELEMENT_DESCRIPTION_MAX;
  const canGenerate = phase === "edit" && (fromClip !== null || description.trim().length >= 5) && !tooLong && name.trim().length > 0 && slotCount <= room;
  // A video uses up to 9 pictures; say plainly when this one would take the ad over.
  const picturesAfter = references.filter((r) => r.media_type === "image").length + slotCount;

  /** The first picture from the description, then every other angle from that picture, one by one. */
  async function generate(source: string | null = null) {
    if (!source && !canGenerate) return;
    setPhase("generating");
    const ids: string[] = [];
    for (let view = 0; view < slotCount; view++) {
      try {
        const res = await remixFetch<{ reference?: { id: string } }>(`/api/remix/projects/${projectId}/elements`, {
          // From an uploaded photo: every angle from that photo (closest likeness); otherwise from the first picture.
          body: { kind, description: desc(), view, ...(source ? { fromReferenceId: source } : ids[0] ? { fromReferenceId: ids[0] } : firstFrom) },
        });
        if (!res.reference?.id) throw new Error("The picture could not be made.");
        ids.push(res.reference.id);
        const made = res.reference.id;
        setViewOf((v) => ({ ...v, [made]: view }));
        setCreatedIds([...ids]);
        await onChange();
      } catch (err) {
        showGlobalToast("error", err instanceof Error ? err.message : "The picture could not be made.");
        break;
      }
    }
    if (source) {
      // The angles now carry the person; the raw upload leaves the ad (it often has a busy background).
      if (ids.length) await remixFetch(`/api/remix/projects/${projectId}/references/${source}`, { method: "DELETE" }).catch(() => {});
      await onChange();
    }
    if (ids.length === 0) { setPhase("edit"); setMode(source ? "upload" : mode); return; }
    // Charles 2026-11-11: "I have to reject the whole batch of 4 not one." The
    // creator sees the pictures first and can redo or remove any single one.
    setPhase("review");
  }

  /** Makes one picture again (same angle, copied from a kept picture so it stays the same), then drops the old one. */
  async function redo(id: string) {
    if (working) return;
    setWorking(id);
    try {
      const view = viewOf[id] ?? 0;
      const source = createdIds.find((x) => x !== id) ?? (view > 0 ? id : undefined);
      const res = await remixFetch<{ reference?: { id: string } }>(`/api/remix/projects/${projectId}/elements`, {
        body: { kind, description: desc(), view, ...(source ? { fromReferenceId: source } : view === 0 ? firstFrom : {}) },
      });
      const made = res.reference?.id;
      if (!made) throw new Error("The picture could not be made.");
      await remixFetch(`/api/remix/projects/${projectId}/references/${id}`, { method: "DELETE" });
      setViewOf((v) => ({ ...v, [made]: view }));
      setCreatedIds((ids) => ids.map((x) => (x === id ? made : x)));
      await onChange();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "The picture could not be made.");
    } finally {
      setWorking(null);
    }
  }

  /** Drops one picture and keeps the rest. */
  async function removeOne(id: string) {
    if (working || createdIds.length <= 1) return;
    setWorking(id);
    try {
      await remixFetch(`/api/remix/projects/${projectId}/references/${id}`, { method: "DELETE" });
      setCreatedIds((ids) => ids.filter((x) => x !== id));
      await onChange();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Could not remove it.");
    } finally {
      setWorking(null);
    }
  }

  async function put(index: number, files: File[]) {
    const next = [...slots];
    // The first photo goes where it was dropped or picked; any extra ones fill the empty slots.
    const order = [index, ...next.map((_, j) => j).filter((j) => j !== index && !next[j])];
    let k = 0;
    for (const file of files) {
      if (k >= order.length) break;
      if (!file.type.startsWith("image/")) { showGlobalToast("error", `${file.name}: photos only here. Use "Upload any file" for videos or audio.`); continue; }
      if (file.size > MAX_IMAGE_BYTES) { showGlobalToast("error", `${file.name}: photos must be 20MB or smaller.`); continue; }
      try { await validateImageFile(file); } catch (err) { showGlobalToast("error", `${file.name}: ${err instanceof Error ? err.message : "this photo can't be used."}`); continue; }
      const i = order[k++];
      if (next[i]) URL.revokeObjectURL(next[i]!.url);
      next[i] = { file, url: URL.createObjectURL(file) };
    }
    setSlots(next);
  }

  /** One photo of the character: uploaded, then every angle and the sheet are built from it. */
  async function buildFromPhoto() {
    const photo = filled[0];
    if (!photo || phase !== "edit" || !name.trim() || !rights || slotCount > room) return;
    try { window.localStorage.setItem(rightsKey, "yes"); } catch { /* asked again next time */ }
    setPhase("uploading");
    try {
      const ext = (photo.file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
      const path = `${userId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from("remix-references").upload(path, photo.file, { contentType: photo.file.type });
      if (error) throw new Error(error.message);
      const res = await remixFetch<{ reference?: { id: string } }>(`/api/remix/projects/${projectId}/references`, {
        body: { storagePath: path, rightsConfirmed: true, role: kind },
      });
      const id = res.reference?.id;
      if (!id) throw new Error("The photo could not be added.");
      fromPhoto.current = id;
      // The progress and review show the pictures being built, as for a described character.
      setMode("generate");
      await generate(id);
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Upload failed.");
      setPhase("edit");
    }
  }

  async function create() {
    if (!canCreate) return;
    try { window.localStorage.setItem(rightsKey, "yes"); } catch { /* asked again next time */ }
    setPhase("uploading");
    const ids: string[] = [];
    try {
      for (const { file } of filled) {
        const ext = (file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
        const path = `${userId}/${crypto.randomUUID()}.${ext}`;
        const { error } = await supabase.storage.from("remix-references").upload(path, file, { contentType: file.type });
        if (error) throw new Error(error.message);
        const res = await remixFetch<{ reference?: { id: string } }>(`/api/remix/projects/${projectId}/references`, {
          body: { storagePath: path, rightsConfirmed: true, role: kind },
        });
        if (res.reference?.id) ids.push(res.reference.id);
      }
      await onChange();
      setCreatedIds(ids);
      setPhase("reading");
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "Upload failed.");
      setPhase("edit");
      if (ids.length) await onChange();
    }
  }

  // Once the agent has read every photo: name them, then save the set to the library.
  const mine = createdIds.map((id) => references.find((r) => r.id === id)).filter(Boolean) as Reference[];
  const everyRead = mine.length === createdIds.length && mine.every((r) => r.dna_status === "ready" || r.dna_status === "failed");
  const allRead = phase === "reading" && everyRead;
  async function saveAll() {
    if (saved.current) return;
    saved.current = true;
    setPhase("saving");
    {
      try {
        for (const r of mine) {
          if (r.dna_status !== "ready") continue;
          await remixFetch(`/api/remix/projects/${projectId}/references/${r.id}`, {
            method: "PATCH", body: { dna: { ...(r.dna ?? {}), name: name.trim(), edited_by_creator: true } },
          });
        }
        let sheetId: string | null = null;
        if (sheetKind) {
          setPhase("sheet");
          try {
            const made = await remixFetch<{ reference?: { id: string } }>(`/api/remix/projects/${projectId}/sheets`, { body: { kind, name: name.trim() } });
            sheetId = made.reference?.id ?? null;
            window.dispatchEvent(new Event("credits-updated"));
            await onChange();
          } catch (err) {
            showGlobalToast("error", `The sheet could not be made (${err instanceof Error ? err.message : "error"}). ${name.trim()} is saved without it; make it later from the card.`);
          }
          setPhase("saving");
        }
        // The sheet leads, so it is the library card's picture.
        await remixFetch("/api/remix/subjects", { body: { projectId, referenceIds: sheetId ? [sheetId, ...createdIds] : createdIds, name: name.trim(), kind } });
        await onChange();
        showGlobalToast("success", `${name.trim()} is saved to your library and in this ad.`);
        onDone();
      } catch (err) {
        showGlobalToast("error", err instanceof Error ? err.message : "Could not save it to your library.");
        onDone();
      }
    }
  }
  useEffect(() => {
    if (!allRead) return;
    // Next tick, not inside the effect itself (saveAll sets state); saved.current stops a second run.
    const t = setTimeout(() => void saveAll(), 0);
    return () => clearTimeout(t);
  }, [allRead]); // eslint-disable-line react-hooks/exhaustive-deps

  if (phase !== "edit") {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto p-5" data-lenis-prevent>
        <div className="mx-auto max-w-2xl space-y-4">
          <p className="flex items-center gap-2 text-[14px] text-white">
            {phase !== "review" && <Dots />} {phase === "review" ? `Check ${name.trim()}: redo or remove any picture, then save.` : phase === "generating" ? `Making ${name.trim()}: picture ${Math.min(createdIds.length + 1, slotCount)} of ${slotCount}…` : phase === "uploading" ? "Uploading your photos…" : phase === "reading" ? `The agent is studying ${name.trim()}…` : phase === "sheet" ? `Making ${name.trim()}'s sheet: every angle in one picture…` : "Saving to your library…"}
          </p>
          <ul className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {(mode === "upload" ? filled.map((s) => s.url) : spec.slots.slice(0, phase === "generating" ? slotCount : createdIds.length).map((_, i) => mine[i]?.preview_url ?? null)).map((src, i) => {
              const r = mine[i];
              const dna = r?.dna as { subject?: string } | null | undefined;
              return (
                <li key={i} className="space-y-1.5">
                  <div className="relative aspect-[3/4] overflow-hidden rounded-xl bg-black">
                    {src ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={src} alt={spec.slots[i]} className="w-full h-full object-cover" />
                    ) : (
                      <span className="absolute inset-0 grid place-items-center border border-dashed border-white/10 rounded-xl text-[11px] text-gray-400">
                        {i === createdIds.length ? <span className="flex flex-col items-center gap-2"><Dots size="lg" />Making it…</span> : "Next"}
                      </span>
                    )}
                    {!src ? null : r?.dna_status === "ready" ? (
                      <span className="absolute top-2 right-2 grid place-items-center w-6 h-6 rounded-full bg-emerald-500 text-black"><Check className="w-3.5 h-3.5" aria-hidden /></span>
                    ) : r?.dna_status === "failed" ? (
                      <span className="absolute top-2 right-2 grid place-items-center w-6 h-6 rounded-full bg-red-500 text-white"><AlertCircle className="w-3.5 h-3.5" aria-hidden /></span>
                    ) : (
                      <span className="absolute inset-0 bg-black/40 grid place-items-center"><Dots size="lg" /></span>
                    )}
                  </div>
                  <p className="text-[11px] text-gray-400 line-clamp-3">{dna?.subject || spec.slots[r && mode === "generate" ? viewOf[r.id] ?? i : i] || "Photo"}</p>
                  {phase === "review" && r && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void redo(r.id)}
                        disabled={working !== null}
                        className="flex flex-1 items-center justify-center gap-1.5 h-8 rounded-lg border border-white/10 text-[12px] text-gray-200 hover:text-white hover:border-white/25 disabled:opacity-40 transition-colors duration-200"
                      >
                        {working === r.id ? <Dots /> : <RotateCcw className="w-3 h-3" aria-hidden />} Redo{price ? ` · ${price} cr` : ""}
                      </button>
                      {createdIds.length > 1 && (
                        <button
                          type="button"
                          onClick={() => void removeOne(r.id)}
                          disabled={working !== null}
                          aria-label="Remove this picture"
                          title="Remove this picture"
                          className="grid place-items-center w-8 h-8 rounded-lg border border-white/10 text-gray-300 hover:text-red-300 hover:border-red-400/40 disabled:opacity-40 transition-colors duration-200"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden />
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-[12px] text-gray-400">It learns the {kind === "character" ? "face, hair and build" : kind === "product" ? "shape, colours, label and logo" : kind === "clothing" ? "cut, fabric and details" : kind === "environment" ? "layout, light and objects" : "colours, light and mood"} from every photo so each shot keeps them the same.</p>
          {phase === "review" && (
            <div className="flex items-center justify-end gap-3">
              {!everyRead && <span className="mr-auto text-[12px] text-gray-400">The agent is still studying the pictures…</span>}
              <button
                type="button"
                onClick={() => void saveAll()}
                disabled={!everyRead || working !== null}
                className="flex items-center gap-2 h-9 px-4 rounded-lg bg-white text-black text-[13px] font-medium hover:bg-gray-200 disabled:opacity-40 transition-colors duration-200"
              >
                <Check className="w-3.5 h-3.5" aria-hidden /> Save {name.trim()}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const nameField = (
    <label className="block space-y-1.5">
      <span className="text-[12px] text-gray-300">Name</span>
      <input
        value={name}
        onChange={(e) => setName(e.target.value.slice(0, 60))}
        placeholder={spec.placeholder}
        className="w-full rounded-lg bg-[#1a1a1d] border border-white/10 focus:border-white/25 px-3 py-2 text-[13px] text-white placeholder:text-gray-400 focus:outline-none"
      />
      <span className="block text-[11px] text-gray-400">Use this name in your message, e.g. &quot;{name.trim() || spec.placeholder.replace("e.g. ", "")} {kind === "product" ? "on a kitchen counter" : "walking into the café"}&quot;.</span>
    </label>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {!fromClip && <div className="px-5 pt-4">
        <div role="tablist" aria-label="Generate or upload" className="inline-flex rounded-xl border border-white/10 bg-[#1a1a1d] p-1">
          {([["generate", "Generate", Sparkles], ["upload", "Upload", Upload]] as const).map(([m, text, Icon]) => (
            <button
              key={m}
              role="tab"
              type="button"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={`flex items-center gap-1.5 h-8 px-4 rounded-lg text-[13px] transition-colors duration-200 ${mode === m ? "bg-white text-black font-medium" : "text-gray-300 hover:text-white"}`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden /> {text}
            </button>
          ))}
        </div>
      </div>}
      {mode === "generate" ? (
        <>
          <div className="flex-1 min-h-0 overflow-y-auto p-5" data-lenis-prevent>
            <div className="grid lg:grid-cols-[1fr_260px] gap-6">
              <div className="space-y-4">
                {fromClip && (
                  <div className="flex items-start gap-4">
                    {fromClip.preview_url && (
                      <video src={fromClip.preview_url} muted controls loop playsInline preload="metadata" className="w-32 aspect-[3/4] flex-shrink-0 rounded-xl bg-black object-cover" />
                    )}
                    <p className="text-[13px] leading-relaxed text-gray-200">Kaizora takes the person from this clip and makes every angle of them, so they look the same in every shot. If the clip has more than one person, say which one below.</p>
                  </div>
                )}
                <label className="block space-y-1.5">
                  <span className="text-[13px] text-white">{fromClip ? <>Who to take from the clip <span className="text-gray-400">(optional)</span></> : `Describe the ${spec.label.toLowerCase()}`}</span>
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={fromClip ? 3 : 7}
                    autoFocus={!fromClip}
                    placeholder={fromClip ? "e.g. the woman in the black jacket" : spec.describe}
                    className="w-full resize-y min-h-20 max-h-[50vh] rounded-lg bg-[#1a1a1d] border border-white/10 focus:border-white/25 px-3 py-2.5 text-[13px] text-white placeholder:text-gray-400 focus:outline-none"
                  />
                  <LengthNote length={description.trim().length} max={ELEMENT_DESCRIPTION_MAX} />
                </label>
                <div>
                  <p className="mb-2 text-[12px] text-gray-300">Kaizora makes {slotCount} matching pictures, each angle from the first so they all show the same {kind === "character" ? "person" : kind === "environment" ? "place" : kind === "style" ? "look" : spec.label.toLowerCase()}:</p>
                  <ul className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {spec.slots.map((label, i) => (
                      <li key={label} className="grid aspect-[3/4] place-items-center rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-3 text-center">
                        <span className="flex flex-col items-center gap-2 text-[12px] text-gray-300">
                          <Sparkles className="w-5 h-5 text-gray-400" aria-hidden />
                          {label}
                          {i === 0 && <span className="text-[10px] text-rose-300">Made first</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                {kind === "character" && !fromClip && <p className="text-[11px] text-gray-400">Always an original person, never a real or famous one.</p>}
              </div>
              <div className="space-y-4">
                {nameField}
                {slotCount > room && <p className="text-[12px] text-red-400">This ad has room for {Math.max(room, 0)} more picture{room === 1 ? "" : "s"}.</p>}
                {slotCount <= room && picturesAfter > VIDEO_REFERENCE_LIMITS.images && (
                  <p className="text-[12px] text-amber-200">This ad will have {picturesAfter} pictures. A video uses up to {VIDEO_REFERENCE_LIMITS.images}, so remove {picturesAfter - VIDEO_REFERENCE_LIMITS.images} before making a video (pictures are fine).</p>
                )}
              </div>
            </div>
          </div>
          <footer className="flex items-center justify-between gap-3 px-5 py-3 border-t border-white/[0.06]">
            <span className="text-[12px] text-gray-400">{slotCount} pictures{sheetKind ? " + a sheet" : ""}{price !== null ? ` · ${(slotCount + (sheetKind ? 1 : 0)) * price} credits` : ""} · saved to your library and added to this ad</span>
            <button
              type="button"
              onClick={() => void generate()}
              disabled={!canGenerate}
              className="flex items-center gap-2 h-9 px-4 rounded-lg bg-white text-black text-[13px] font-medium hover:bg-gray-200 disabled:opacity-40 transition-colors duration-200"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden /> {fromClip ? "Make character from clip" : `Generate ${spec.label.toLowerCase()}`}
            </button>
          </footer>
        </>
      ) : (
      <>
      <div className="flex-1 min-h-0 overflow-y-auto p-5" data-lenis-prevent>
        <div className="grid lg:grid-cols-[1fr_260px] gap-6">
          <div>
            {onePhoto ? (
              <>
                <p className="mb-1 text-[13px] text-white">Upload one photo of the character</p>
                <p className="mb-4 text-[12px] text-gray-400">Kaizora builds every angle (face, side profile, full body, another angle) and the character sheet from it. A clear, well-lit photo of the face works best.</p>
              </>
            ) : (
              <>
                <p className="mb-1 text-[13px] text-white">Add {slotCount === 3 ? "1 to 3" : `1 to ${slotCount}`} photos <span className="text-gray-400">· more angles = more consistent results</span></p>
                <p className="mb-4 text-[12px] text-gray-400">{spec.tip}</p>
              </>
            )}
            <ul className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {(onePhoto ? slots.slice(0, 1) : slots).map((s, i) => (
                <li key={i}>
                  <div
                    onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void put(i, Array.from(e.dataTransfer.files)); }}
                    className="group relative aspect-[3/4] overflow-hidden rounded-xl border border-dashed border-white/15 bg-white/[0.02] hover:border-rose-400/60 transition-colors duration-200"
                  >
                    <button
                      type="button"
                      onClick={() => { target.current = i; fileInput.current?.click(); }}
                      aria-label={s ? `Replace: ${spec.slots[i]}` : `Add photo: ${spec.slots[i]}`}
                      className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center"
                    >
                      {s ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={s.url} alt="" className="absolute inset-0 w-full h-full object-cover" />
                      ) : (
                        <>
                          <ImagePlus className="w-6 h-6 text-gray-400 group-hover:text-rose-300" aria-hidden />
                          <span className="text-[12px] text-gray-300">{onePhoto ? "The character's photo" : spec.slots[i]}</span>
                          {i === 0 && !onePhoto && <span className="text-[10px] text-rose-300">Most important</span>}
                        </>
                      )}
                    </button>
                    {s && (
                      <>
                        <span className="absolute inset-x-0 bottom-0 bg-black/70 px-2 py-1 text-[11px] text-white truncate">{onePhoto ? "The character's photo" : spec.slots[i]}</span>
                        <button
                          type="button"
                          onClick={() => { URL.revokeObjectURL(s.url); setSlots((all) => all.map((x, j) => (j === i ? null : x))); }}
                          aria-label={`Remove photo: ${spec.slots[i]}`}
                          className="absolute top-2 right-2 p-1 rounded-lg bg-black/70 text-gray-200 hover:text-red-400"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-4">
            {nameField}
            {!rights && (
              <label className="flex items-start gap-2 text-[12px] text-gray-300">
                <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-0.5 accent-rose-500" />
                I own these photos or have the rights (and any needed consent from people shown) to use them.
              </label>
            )}
            {(onePhoto ? slotCount > room : filled.length > room) && <p className="text-[12px] text-red-400">This ad has room for {Math.max(room, 0)} more photo{room === 1 ? "" : "s"}.</p>}
          </div>
        </div>
      </div>
      <footer className="flex items-center justify-between gap-3 px-5 py-3 border-t border-white/[0.06]">
        <span className="text-[12px] text-gray-400">
          {onePhoto
            ? `1 photo → ${slotCount} pictures + a sheet${price !== null ? ` · ${(slotCount + 1) * price} credits` : ""} · saved to your library and added to this ad`
            : `${filled.length}/${slotCount} photos${sheetKind ? ` + a sheet${price !== null ? ` (${price} credits)` : ""}` : ""} · saved to your library and added to this ad`}
        </span>
        {onePhoto ? (
          <button
            type="button"
            onClick={() => void buildFromPhoto()}
            disabled={phase !== "edit" || !filled[0] || !name.trim() || !rights || slotCount > room}
            className="flex items-center gap-2 h-9 px-4 rounded-lg bg-white text-black text-[13px] font-medium hover:bg-gray-200 disabled:opacity-40 transition-colors duration-200"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden /> Build character
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void create()}
            disabled={!canCreate}
            className="flex items-center gap-2 h-9 px-4 rounded-lg bg-white text-black text-[13px] font-medium hover:bg-gray-200 disabled:opacity-40 transition-colors duration-200"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden /> Upload {spec.label.toLowerCase()}
          </button>
        )}
      </footer>
      </>
      )}
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; void put(target.current, files); }}
      />
    </div>
  );
}
