"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Eye, EyeOff, Loader2, Plus, Music, Film, Volume2, Mic, MicOff, X, RectangleVertical, Clock, Wand2, Video, Image as ImageIcon, Sparkles, Undo2, SlidersHorizontal, Maximize2 } from "lucide-react";
import Dots from "./Dots";
import ChipMenu from "./ChipMenu";
import Link from "next/link";
import { INSTRUCTION_MAX } from "@/lib/remix/blueprintRules";
import { useDictation, withSpoken } from "@/app/hooks/useDictation";

/** The prompt boxes hold what a plan keeps whole: 6,000 characters (Charles 2026-11-17: "Adjust prompt boxes to 6,000"). */
const PROMPT_MAX = INSTRUCTION_MAX;
import { AGENT_ASK_EVENT, AGENT_RESTORE_EVENT } from "./AgentChat";
import { OPEN_LIBRARY_EVENT, NEW_CHARACTER_EVENT } from "./ReferenceStack";
import { OPEN_SHEET_EVENT, sheetTitle } from "./CharacterSheet";
import { promptIdeas } from "@/lib/remix/promptIdeas";
import { suggestOutputType } from "@/lib/remix/workflowRules";
import { QUALITY_INFO, QUALITY_TIERS, type QualityTier } from "@/lib/remix/qualityRules";
import AdShowcase, { AdChips } from "./AdShowcase";
import { adShortcutText } from "@/lib/remix/adFormatRules";
import { landingIdeaFor } from "@/lib/landingIdeas";
import { AgentBadge, AgentPipeline } from "./AgentShowcase";
import { remixFetch } from "@/lib/remix/clientApi";
import { ENHANCE_CLIENT_LIMIT_MS } from "@/lib/remix/promptEnhanceRules";
import { showGlobalToast } from "@/lib/globalToast";
import { PromptHistoryButton } from "./PromptHistory";
import { useLeftOut } from "./referenceSelection";
import { elementChips } from "./elementChips";
import { firstFrameSrc, useHoverVideo, useRefreshBeforeExpiry } from "../../HoverVideo";
import type { Reference } from "./types";
import { ELEMENT_DESCRIPTION_MAX } from "@/lib/remix/elementGenRules";
import { LengthNote } from "./LengthNote";

/** Runs Enhance on the text sent with it (a visitor pressed Enhance on the landing page, then signed in). */
export const AGENT_ENHANCE_EVENT = "kaizora-agent-enhance";

const TYPE_MS = 22;
const HOLD_MS = 2600;
const FALLBACK = ["a 10-second vertical ad of her holding the product", "make the motion smoother and add captions"];
const SHOWN_ELEMENTS = 6;
/** With a result on the stage and the bar at rest: fewer thumbnails, one line of text. */
const SHOWN_ELEMENTS_AT_REST = 3;
/** The start screen's box is big (Charles 2026-11-21: "Make the prompt box larger horizontal and vertical"). */
const BOX_MAX_HOME = 320;
const BOX_MAX_OPEN = 144;
const BOX_MAX_REST = 36;

/**
 * The landing page is this same start screen with no project yet (Charles 2026-11-21: "the user will
 * have access to the page but the features are locked behind sign up and sign in"). Anything that
 * needs an account or a project goes through `gate` instead, with what has been typed so far.
 */
export type FrontDoor = {
  gate: (action: "generate" | "elements" | "enhance", text: string) => void;
  /** Signed in: their own examples, recent work and agent record can be read. */
  signedIn: boolean;
  /** Above the heading (the animated phoenix). */
  top?: ReactNode;
  /** Under the heading: the free credits, or the balance. */
  subtitle?: ReactNode;
  /** Beside Generate: the credits it runs on. */
  credits?: ReactNode;
  /** In the elements row, after the Elements button: the photos a visitor added (lib/visitorPhotos.ts). */
  extras?: ReactNode;
  /** Under the start screen's own sections: more examples, the marketplace, the rest of Kaizora. */
  after?: ReactNode;
};

/**
 * Ideas from the creator's own files, typed into the empty box one after
 * another (free: built from the files' roles, no AI call). Tab takes the one shown.
 */
function useTypedIdea(references: Reference[], hasResult: boolean, active: boolean): string {
  const ideas = promptIdeas(references, (suggestOutputType(references) ?? "video") as "image" | "video" | "audio");
  const list = ideas.length ? ideas : hasResult ? [FALLBACK[1]] : [FALLBACK[0]];
  const key = list.join("|");
  const [shown, setShown] = useState("");
  useEffect(() => {
    if (!active) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const all = key.split("|");
    let idea = 0;
    let chars = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const target = all[idea];
      if (reduced) {
        setShown(target);
        idea = (idea + 1) % all.length;
        timer = setTimeout(tick, HOLD_MS * 2);
        return;
      }
      chars += 1;
      setShown(target.slice(0, chars));
      if (chars < target.length) timer = setTimeout(tick, TYPE_MS);
      else {
        chars = 0;
        idea = (idea + 1) % all.length;
        timer = setTimeout(tick, HOLD_MS);
      }
    };
    timer = setTimeout(tick, 300);
    return () => clearTimeout(timer);
  }, [key, active]);
  return shown;
}

type Prices = Record<QualityTier, { video10s: number; image: number }>;

const priceLists = new Map<string, Promise<Prices | null>>();

/**
 * Credits per quality, read once per page (shown before anything runs; the landing page's estimate reads
 * the same list). Visitors on the landing page read the public list.
 */
export function useQualityPrices(visitor: boolean): Prices | null {
  const [prices, setPrices] = useState<Prices | null>(null);
  useEffect(() => {
    const url = visitor ? "/api/credits/quality-prices" : "/api/remix/quality-prices";
    if (!priceLists.has(url)) {
      priceLists.set(
        url,
        remixFetch<{ prices: Prices }>(url)
          .then((r) => r.prices)
          .catch(() => {
            priceLists.delete(url);
            return null;
          }),
      );
    }
    let live = true;
    void priceLists.get(url)!.then((p) => live && setPrices(p));
    return () => {
      live = false;
    };
  }, [visitor]);
  return prices;
}

/** What the creator fixed by hand; unset = Auto (the agent decides). */
export type Prefs = { type?: "image" | "video"; aspectRatio?: string; duration?: number; sound?: "original" | "new"; voice?: "studio" | "model" };

type Recent = { id: string; title: string; versions: number; latest: { media_type: string; preview_url: string | null } | null };

/** The creator's latest results, for the start screen; read again when the preview links have expired (an hour). */
function useRecent(active: boolean): { items: Recent[]; refresh: () => void } {
  const [items, setItems] = useState<Recent[]>([]);
  const [round, setRound] = useState(0);
  const lastRefresh = useRef(0);
  useEffect(() => {
    if (!active) return;
    remixFetch<{ projects: Recent[] }>("/api/remix/projects")
      .then((r) => setItems(r.projects.filter((p) => p.versions > 0 && p.latest?.preview_url).slice(0, 8)))
      .catch(() => setItems([]));
  }, [active, round]);
  const refresh = useCallback(() => {
    if (Date.now() - lastRefresh.current < 30_000) return;
    lastRefresh.current = Date.now();
    setRound((n) => n + 1);
  }, []);
  useRefreshBeforeExpiry(refresh, active);
  return { items, refresh };
}

/** One recent creation: a video plays while the pointer (or keyboard focus) is on the card. */
function RecentCard({ p, onBroken }: { p: Recent; onBroken: () => void }) {
  const { ref, cardHandlers, videoHandlers, loading } = useHoverVideo(onBroken);
  return (
    <Link href={`/remix/studio/${p.id}`} className="group block" {...(p.latest?.media_type === "video" ? cardHandlers : {})}>
      <div className="relative aspect-[4/5] rounded-xl overflow-hidden bg-[#151517] border border-white/[0.08] group-hover:border-white/25 transition-colors duration-200">
        {loading && (
          <span className="absolute right-2 top-2 z-10 grid place-items-center w-6 h-6 rounded-full bg-black/60" role="status" aria-label="Loading the video">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-white" aria-hidden />
          </span>
        )}
        {p.latest?.media_type === "video" ? (
          <video
            ref={ref}
            src={p.latest.preview_url ? firstFrameSrc(p.latest.preview_url) : undefined}
            muted
            loop
            playsInline
            preload="metadata"
            {...videoHandlers}
            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : p.latest?.media_type === "audio" ? (
          <span className="grid place-items-center w-full h-full text-gray-400"><Music className="w-6 h-6" /></span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.latest?.preview_url ?? ""} alt="" className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
        )}
      </div>
      <p className="mt-1.5 text-[12px] text-gray-300 group-hover:text-white truncate transition-colors duration-200">{p.title}</p>
    </Link>
  );
}

const SHAPES = ["9:16", "16:9", "1:1", "4:3", "3:4"] as const;
const SHAPE_HINTS: Record<string, string> = { "9:16": "Reels, TikTok", "16:9": "YouTube", "1:1": "Feed", "4:3": "Classic", "3:4": "Portrait" };
const LENGTHS = [5, 10, 15, 20, 25, 30] as const;


/**
 * The studio's front door: the creator's elements and characters, what to
 * make, visible settings (Type, Shape, Length, Quality) that start on Auto,
 * and voice. The Kaizora Agent plans, makes and checks; anything set by hand
 * here wins over its guess (Charles 2026-11-09: "where are the controls if the
 * user does not trust the agent?").
 */
export default function AgentPrompt({
  hasResult,
  references,
  initialText = "",
  quality,
  onQuality,
  prefs,
  onPrefs,
  projectId,
  onReferencesChanged,
  frontDoor,
}: {
  hasResult: boolean;
  references: Reference[];
  initialText?: string;
  quality: QualityTier;
  onQuality: (q: QualityTier) => void;
  prefs: Prefs;
  onPrefs: (p: Prefs) => void;
  projectId: string;
  /** A new character was added: reload the project's elements. */
  onReferencesChanged: () => void | Promise<void>;
  /** On the landing page: no project, and what needs an account is gated (see FrontDoor). */
  frontDoor?: FrontDoor;
}) {
  // What reads the creator's own work runs only with an account.
  const member = !frontDoor || frontDoor.signedIn;
  // A hand-off (Decision Layer) arrives with its first prompt already written.
  const [text, setText] = useState(initialText);
  // Enhance (Charles 2026-11-12: "I had to get a prompt from ChatGPT because the agent prompt was not advanced enough"):
  // the agent rewrites the idea into a production-ready prompt, in the box, to read or edit before Generate.
  const [enhancing, setEnhancing] = useState(false);
  // The box grows with what is in it, also when the agent writes there (Enhance), up to a few lines (then it scrolls).
  const box = useRef<HTMLTextAreaElement>(null);
  // With a result on the stage the bar rests as ONE quiet row (elements, the text, Generate): the
  // result keeps the screen. Its settings and the ad shortcuts show while the bar is in use (a click
  // or a key inside it) and fold away on a click outside, Esc, or Generate. Nothing is removed.
  // (2026-11-14: "everything is visible so the screen looks cluttered".)
  const root = useRef<HTMLElement>(null);
  const [active, setActive] = useState(false);
  const open = !hasResult || active;
  // Really inside the bar on the page (a dialog opened from it is drawn elsewhere and does not count).
  const inBar = (target: EventTarget | null) => target instanceof Node && Boolean(root.current?.contains(target));
  // The bar changes height when it opens or folds, and the canvas follows it. That only ever
  // happens on a finished click or a key, never between press and release: a button that moved
  // from under the pointer mid-click would lose its click, and a press on the text would become
  // a selection.
  const pressing = useRef(false);
  useEffect(() => {
    if (!hasResult) return;
    const pressed = () => {
      pressing.current = true;
    };
    const released = () => {
      pressing.current = false;
    };
    const away = (e: Event) => {
      pressing.current = false;
      // By the path the click took, not by where its target is now: a button the click itself
      // took off the bar (the settings chip, Undo) was still a click inside it.
      const bar = root.current;
      if (bar && !e.composedPath().includes(bar)) setActive(false);
    };
    const esc = (e: KeyboardEvent) => {
      // An open menu closes first (ChipMenu); the next Esc folds the bar.
      if (e.key !== "Escape" || root.current?.querySelector('[role="listbox"]')) return;
      setActive(false);
      const focused = document.activeElement as HTMLElement | null;
      if (focused && root.current?.contains(focused)) focused.blur();
    };
    document.addEventListener("pointerdown", pressed, true);
    document.addEventListener("pointerup", released, true);
    // A click outside folds it; so does a touch that turned into a scroll (no click follows).
    document.addEventListener("click", away, true);
    document.addEventListener("pointercancel", away, true);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", pressed, true);
      document.removeEventListener("pointerup", released, true);
      document.removeEventListener("click", away, true);
      document.removeEventListener("pointercancel", away, true);
      document.removeEventListener("keydown", esc);
    };
  }, [hasResult]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const cap = !hasResult ? BOX_MAX_HOME : active ? BOX_MAX_OPEN : BOX_MAX_REST;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, cap)}px`;
    if (!open) el.scrollTop = 0;
  }, [text, hasResult, active, open]);
  const [beforeEnhance, setBeforeEnhance] = useState<string | null>(null);
  // A long prompt gets the whole screen to write in (Charles 2026-11-16: "There still not enough
  // room for long advanced prompts"): the same text, in a big box.
  const [bigEditor, setBigEditor] = useState(false);
  async function enhance(from = text) {
    if (frontDoor) return frontDoor.gate("enhance", from);
    if (enhancing) return;
    setEnhancing(true);
    // Never left on "Writing…" (Charles 2026-11-13: "It got stuck as well"): the button gives up by itself.
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), ENHANCE_CLIENT_LIMIT_MS);
    try {
      const res = await remixFetch<{ kind: string; prompt: string; learnedFrom: number }>(`/api/remix/projects/${projectId}/agent/enhance`, {
        body: { text: from, output: { type: prefs.type, aspectRatio: prefs.aspectRatio, duration: prefs.duration } },
        signal: limit.signal,
      });
      setBeforeEnhance(from);
      setText(res.prompt);
      // The brief is there to be read and edited: the bar opens for it.
      setActive(true);
      window.dispatchEvent(new Event("credits-updated"));
      showGlobalToast(
        "success",
        `Written as ${res.kind ? `a ${res.kind}` : "a full brief"}${res.learnedFrom ? `, using what worked in ${res.learnedFrom} of your past pieces` : ""}. Edit anything, then Generate.`,
      );
    } catch (err) {
      showGlobalToast("error", limit.signal.aborted ? "That took too long. Try Enhance again." : err instanceof Error ? err.message : "The prompt could not be written.");
    } finally {
      clearTimeout(timer);
      setEnhancing(false);
    }
  }
  // Enhance asked for from elsewhere (the landing page, carried through sign-up): the text goes in the box and is written up.
  const enhanceNow = useRef(enhance);
  useEffect(() => {
    enhanceNow.current = enhance;
  });
  useEffect(() => {
    const run = (e: Event) => {
      const value = (e as CustomEvent<string>).detail;
      if (typeof value !== "string" || !value.trim()) return;
      setText(value);
      void enhanceNow.current(value);
    };
    window.addEventListener(AGENT_ENHANCE_EVENT, run);
    return () => window.removeEventListener(AGENT_ENHANCE_EVENT, run);
  }, []);
  // An ad type keeps what is already typed and turns it into that ad.
  // With a result open and nothing typed, it turns that result into the ad type.
  const pickAd = (shortcut: string) => {
    // On the landing page an ad type fills a complete example to change, at its own length and shape
    // (lib/landingIdeas.ts): a visitor has no characters or products yet.
    const idea = frontDoor ? landingIdeaFor(shortcut) : null;
    if (idea) {
      setText(idea.prompt);
      onPrefs({ ...prefs, type: "video", duration: idea.duration, aspectRatio: idea.aspectRatio });
      box.current?.focus();
      box.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setText((current) => adShortcutText(current, shortcut, hasResult));
  };
  const idea = useTypedIdea(references, hasResult, !text);
  // A message the agent could not take comes back here, so nothing typed is lost.
  useEffect(() => {
    const restore = (e: Event) => {
      const value = (e as CustomEvent<string>).detail;
      if (typeof value === "string") setText(value);
    };
    window.addEventListener(AGENT_RESTORE_EVENT, restore);
    return () => window.removeEventListener(AGENT_RESTORE_EVENT, restore);
  }, []);
  const prices = useQualityPrices(!member);
  const { items: recent, refresh: refreshRecent } = useRecent(!hasResult && member);
  const [before, setBefore] = useState("");
  const dictation = useDictation((spoken) => setText(withSpoken(before, spoken)));
  const [newCharacter, setNewCharacter] = useState<string | null>(null);
  const [charPrice, setCharPrice] = useState<number | null>(null);
  const [charBusy, setCharBusy] = useState(false);
  const [charError, setCharError] = useState<string | null>(null);
  const openNewCharacter = () => {
    setNewCharacter("");
    setCharError(null);
    remixFetch<{ credits: number }>(`/api/remix/projects/${projectId}/characters`)
      .then((r) => setCharPrice(r.credits))
      .catch(() => setCharPrice(null));
  };
  async function createCharacter() {
    if (!newCharacter || newCharacter.trim().length < 5 || newCharacter.trim().length > ELEMENT_DESCRIPTION_MAX) return;
    setCharBusy(true);
    setCharError(null);
    try {
      const res = await remixFetch<{ reference?: { id: string } }>(`/api/remix/projects/${projectId}/characters`, { body: { description: newCharacter.trim() } });
      window.dispatchEvent(new Event("credits-updated"));
      await onReferencesChanged();
      setNewCharacter(null);
      // Straight into its sheet, to name it and add direction.
      if (res.reference?.id) window.dispatchEvent(new CustomEvent(OPEN_SHEET_EVENT, { detail: res.reference.id }));
    } catch (err) {
      setCharError(err instanceof Error ? err.message : "The character could not be made.");
    } finally {
      setCharBusy(false);
    }
  }
  // Scrolled past the box (new project): a small message box waits at the bottom, gone again on the way back up.
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxGone, setBoxGone] = useState(false);
  useEffect(() => {
    const el = boxRef.current;
    if (!el || hasResult) {
      setBoxGone(false);
      return;
    }
    const io = new IntersectionObserver(([e]) => setBoxGone(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, [hasResult]);
  const ask = (value = text.trim()) => {
    // The landing page: sign in first (or, signed in, on into the studio with it).
    if (frontDoor) return frontDoor.gate("generate", value);
    if (!value) return;
    window.dispatchEvent(new CustomEvent(AGENT_ASK_EVENT, { detail: value }));
    setText("");
    // The agent is working: the bar folds, the stage is the result's.
    setActive(false);
  };
  const addElements = () => (frontDoor ? frontDoor.gate("elements", text) : window.dispatchEvent(new CustomEvent(OPEN_LIBRARY_EVENT)));
  // Take an element out of this ad, right from the text box (Charles 2026-11-12).
  const [removing, setRemoving] = useState<string | null>(null);
  async function removeElement(r: Reference) {
    setRemoving(r.id);
    try {
      await remixFetch(`/api/remix/projects/${projectId}/references/${r.id}`, { method: "DELETE" });
      await onReferencesChanged();
    } catch (err) {
      showGlobalToast("error", err instanceof Error ? err.message : "That element could not be removed.");
    } finally {
      setRemoving(null);
    }
  }
  // "Describe a character" is opened from the library now.
  useEffect(() => {
    window.addEventListener(NEW_CHARACTER_EVENT, openNewCharacter);
    return () => window.removeEventListener(NEW_CHARACTER_EVENT, openNewCharacter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  const openSheet = (id: string) => window.dispatchEvent(new CustomEvent(OPEN_SHEET_EVENT, { detail: id }));
  // Which references go into the next generation (referenceSelection.ts): all unless left out.
  const selection = useLeftOut(projectId, references.map((r) => r.id));
  // One chip per element: a named character or product with all its pictures (elementChips.ts).
  const chips = elementChips(references);
  const shown = chips.slice(0, open ? SHOWN_ELEMENTS : SHOWN_ELEMENTS_AT_REST);
  const more = chips.length - shown.length;
  const nameOf = (r: Reference) => (r.dna as { name?: string } | null)?.name || r.role;
  const showLength = prefs.type !== "image";
  // What is set, in a few words, on the bar at rest: the quality and its price always (it is paid), then anything fixed by hand.
  const tierPrice = prices?.[quality];
  const settingsNow = [
    `${QUALITY_INFO[quality].label}${tierPrice ? ` ${tierPrice.video10s > 0 ? perSecond(tierPrice.video10s) : "free now"}` : ""}`,
    prefs.type === "video" ? "Video" : prefs.type === "image" ? "Image" : null,
    prefs.aspectRatio ?? null,
    showLength && prefs.duration ? `${prefs.duration} s` : null,
    showLength && prefs.voice === "studio" ? "Studio voice" : null,
  ].filter(Boolean).join(" · ");

  // Type first: Auto lets the agent choose; Video or Image fixes it. First in the settings row above the box.
  const typeTabs = (
    <div role="radiogroup" aria-label="Type" className="flex w-fit items-center gap-0.5 p-0.5 rounded-lg border border-white/10 bg-[#121214]">
      {([["auto", "Auto", Wand2], ["video", "Video", Video], ["image", "Image", ImageIcon]] as const).map(([v, label, Icon]) => {
        const on = (prefs.type ?? "auto") === v;
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onPrefs({ ...prefs, type: v === "auto" ? undefined : v })}
            className={`flex items-center gap-1.5 h-7 px-3 rounded-md text-[12px] transition-colors duration-200 ${
              on ? (hasResult ? "bg-white/[0.12] text-white" : "bg-rose-600 text-white") : "text-gray-400 hover:text-white"
            }`}
          >
            {!hasResult && <Icon className="w-3.5 h-3.5" aria-hidden />}
            {label}
          </button>
        );
      })}
    </div>
  );

  return (
    <section
      ref={root}
      aria-label="Create"
      data-bar={hasResult ? (open ? "open" : "rest") : "home"}
      // A click anywhere in the bar opens it (with the click, once its button has taken it).
      // Tabbing in opens it; tabbing out folds it. A press alone changes nothing (see `pressing`).
      onClickCapture={(e) => {
        if (inBar(e.target)) setActive(true);
      }}
      onFocus={(e) => {
        if (!pressing.current && inBar(e.target) && (e.target as Element).matches(":focus-visible")) setActive(true);
      }}
      onBlur={(e) => {
        if (!pressing.current && e.relatedTarget && !inBar(e.relatedTarget)) setActive(false);
      }}
      // The start screen's box covers most of the screen (Charles 2026-11-21: "The width should cover 80% of the screen").
      className={`relative mx-auto w-full flex-shrink-0 ${hasResult ? "max-w-[920px]" : "lg:max-w-[min(80vw,1480px)]"}`}
    >
      {/* An empty project asks one plain question; the agent does the rest. */}
      {!hasResult && (
        <div className="mb-6 flex flex-col items-center text-center">
          {frontDoor?.top ?? <AgentBadge />}
          {frontDoor ? (
            <h1 className="mt-4 text-3xl sm:text-[44px] font-semibold leading-[1.1] tracking-tight text-white">What would you like to create?</h1>
          ) : (
            <h2 className="mt-1 text-3xl sm:text-[38px] font-semibold leading-[1.1] tracking-tight text-white">What would you like to create?</h2>
          )}
          {frontDoor?.subtitle}
        </div>
      )}

      {/* Visible settings above the box, apart from the text (Charles 2026-11-21: "pulling the settings from the bottom
          interior of the prompt box… and placing them above the prompt box… This clearly separates text from settings").
          Each starts on Auto (the agent picks); anything set here wins. */}
      {open && <div data-settings-row className={`mb-3 flex flex-wrap items-center gap-2 ${hasResult ? "kz-rise" : "justify-center"}`}>
          {typeTabs}
          <ChipMenu
            label="Shape"
            icon={<RectangleVertical className="w-3.5 h-3.5" />}
            value={prefs.aspectRatio ?? null}
            up={hasResult}
            named={!hasResult}
            options={[{ value: null, label: "Auto", hint: "agent picks" }, ...SHAPES.map((s) => ({ value: s, label: s, hint: SHAPE_HINTS[s] }))]}
            onChange={(v) => onPrefs({ ...prefs, aspectRatio: v ?? undefined })}
          />
          {showLength && (
            <ChipMenu
              label="Length"
              icon={<Clock className="w-3.5 h-3.5" />}
              value={prefs.duration ?? null}
              up={hasResult}
              named={!hasResult}
              options={[{ value: null, label: "Auto", hint: "agent picks" }, ...LENGTHS.map((l) => ({ value: l, label: `${l} s`, hint: l > 15 ? "Premium only" : undefined }))]}
              onChange={(v) => {
                onPrefs({ ...prefs, duration: v ?? undefined });
                // Over 15 s is made and priced as Premium: the switch says so (Charles 2026-11-17:
                // "It's confusing when we have Budget 30s but it's actually premium").
                if (v != null && v > 15 && quality !== "premium") onQuality("premium");
              }}
            />
          )}
          {/* Only when a clip is being remixed: keep its sound or make new (Charles 2026-11-11). */}
          {showLength && references.some((r) => r.media_type === "video") && (
            <ChipMenu
              label="Sound"
              icon={<Volume2 className="w-3.5 h-3.5" />}
              value={prefs.sound ?? null}
              up={hasResult}
              named={!hasResult}
              options={[
                { value: null, label: "Auto", hint: "agent picks" },
                { value: "original" as const, label: "Original", hint: "keep the clip's sound" },
                { value: "new" as const, label: "New", hint: "make new sound" },
              ]}
              onChange={(v) => onPrefs({ ...prefs, sound: v ?? undefined })}
            />
          )}
          {/* Who speaks (Charles 2026-11-17: "the user should have a way to fix the audio"): the video's
              own voice, or a studio voice read first that the mouth follows. No model names on screen. */}
          {showLength && (
            <ChipMenu
              label="Voice"
              icon={<Mic className="w-3.5 h-3.5" />}
              value={prefs.voice ?? null}
              up={hasResult}
              named={!hasResult}
              options={[
                { value: null, label: "Auto", hint: "the video's own voice" },
                { value: "model" as const, label: "Video's own", hint: "the video speaks with its own voice" },
                { value: "studio" as const, label: "Studio voice", hint: "a natural studio read, clean and level, the lips follow it" },
              ]}
              onChange={(v) => onPrefs({ ...prefs, voice: v ?? undefined })}
            />
          )}
          <QualitySwitch
            value={quality}
            onChange={(q) => {
              // Budget or Standard with a length only Premium makes: the length goes back to Auto.
              if (q !== "premium" && showLength && (prefs.duration ?? 0) > 15) onPrefs({ ...prefs, duration: undefined });
              onQuality(q);
            }}
            prices={prices}
          />
      </div>}

      {/* Lights up only while the cursor is over it (Charles 2026-11-09, like his reference). */}
      <div
        ref={boxRef}
        className={`rounded-2xl bg-[#151517] border focus-within:border-white/20 transition-[border-color,box-shadow] duration-300 hover:border-rose-500/60 hover:shadow-[0_0_0_1px_rgba(244,63,94,0.14),0_0_44px_rgba(244,63,94,0.14)] ${
          hasResult ? "border-white/10 shadow-[0_8px_30px_rgba(0,0,0,0.35)]" : "border-white/[0.14] shadow-[0_24px_70px_rgba(0,0,0,0.55)]"
        }`}
      >
        {/* Open: the text has the whole top of the box, the elements and buttons sit along its bottom (Charles 2026-11-21:
            "drop the settings including Elements from the top of the prompt box to the bottom interior"). At rest under a
            result: one quiet row. Moved with order, never re-mounted, so the text keeps its focus when the bar opens. */}
        <div className={`flex gap-2 ${open ? "flex-wrap items-center" : "items-start"} ${hasResult ? "p-3" : "p-3 sm:p-4"}`}>
          <div className={`flex items-center gap-1.5 ${open ? "order-3 min-w-0 flex-1 flex-wrap" : "flex-shrink-0 pt-0.5"}`}>
            <button
              type="button"
              onClick={addElements}
              aria-label="Add Elements & Characters"
              title="Add Elements & Characters"
              className={`flex items-center gap-1.5 h-8 rounded-lg border border-white/10 hover:bg-white/[0.06] text-[12px] text-gray-200 hover:text-white transition-colors duration-200 ${references.length ? "w-8 justify-center" : "px-2.5"}`}
            >
              <Plus className="w-4 h-4" aria-hidden />
              {/* Named in full until the first one is added; then the thumbnails say it (short on phones). */}
              {!references.length && (
                <span className="whitespace-nowrap">
                  Elements<span className="hidden sm:inline"> &amp; Characters</span>
                </span>
              )}
            </button>
            {frontDoor?.extras}
            {shown.map((chip) => {
              const r = chip.cover;
              const ids = chip.refs.map((x) => x.id);
              const out = ids.every((id) => selection.isLeftOut(id));
              const partly = !out && ids.some((id) => selection.isLeftOut(id));
              const label = chip.name ?? nameOf(r);
              const count = chip.refs.length;
              const reading = chip.refs.some((x) => x.dna_status === "pending" || x.dna_status === "analyzing");
              return (
              <span key={chip.key} className="group relative flex">
              <button
                type="button"
                onClick={() => openSheet(r.id)}
                title={`${label}${count > 1 ? ` · ${count} pictures` : ""} · open its ${sheetTitle(r.role).toLowerCase()}${out ? " · left out of the next generation" : partly ? " · some pictures left out" : ""}`}
                className={`relative flex h-8 items-center gap-1.5 rounded-md bg-white/[0.06] hover:ring-1 hover:ring-white/40 transition-[box-shadow,opacity] duration-200 ${chip.name ? "pr-2" : ""} ${out ? "opacity-35 grayscale" : ""}`}
              >
                <span className="relative block w-8 h-8 shrink-0 overflow-hidden rounded-md">
                  {r.media_type === "image" && r.preview_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.preview_url} alt={`${label} element`} className="w-full h-full object-cover" />
                  ) : (
                    <span className="grid place-items-center w-full h-full text-gray-300" aria-label={`${r.role} ${r.media_type}`}>
                      {r.media_type === "audio" ? <Music className="w-3.5 h-3.5" /> : <Film className="w-3.5 h-3.5" />}
                    </span>
                  )}
                  {reading && <span className="absolute inset-0 bg-black/60 animate-pulse" aria-label="Reading" />}
                </span>
                {chip.name && <span className="max-w-[5.5rem] truncate text-[11px] text-gray-200">{chip.name}</span>}
                {count > 1 && <span className="text-[10px] tabular-nums text-gray-400" aria-label={`${count} pictures`}>{count}</span>}
              </button>
              <button
                type="button"
                onClick={() => selection.toggleMany(ids)}
                aria-pressed={!out}
                aria-label={out ? `Use ${label} in the next generation` : `Leave ${label} out of the next generation`}
                title={out ? "Left out: tap to use it" : partly ? "Some pictures are left out: tap to leave it all out" : "Used: tap to leave it out"}
                className={`absolute -bottom-1.5 -left-1.5 grid place-items-center w-4 h-4 rounded-full border text-gray-200 hover:text-white transition-opacity duration-150 ${out ? "bg-rose-600 border-rose-400 opacity-100" : "bg-black border-white/25 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"}`}
              >
                {out ? <EyeOff className="w-2.5 h-2.5" aria-hidden /> : <Eye className="w-2.5 h-2.5" aria-hidden />}
              </button>
              {/* A whole element is removed in Elements, where each picture is shown. */}
              {count === 1 && (
              <button
                type="button"
                onClick={() => void removeElement(r)}
                disabled={removing === r.id}
                aria-label={`Remove ${label}`}
                title={`Remove ${label}`}
                className="absolute -top-1.5 -right-1.5 grid place-items-center w-4 h-4 rounded-full bg-black border border-white/25 text-gray-200 hover:text-white hover:bg-rose-600 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity duration-150 disabled:opacity-40"
              >
                <X className="w-2.5 h-2.5" aria-hidden />
              </button>
              )}
              </span>
              );
            })}
            {more > 0 && <span className="text-[11px] text-gray-400">+{more}</span>}
            {selection.leftOut.length > 0 && (
              <button type="button" onClick={selection.useAll} className="text-[11px] text-rose-200 hover:text-white whitespace-nowrap" title="Use every element again">
                {selection.leftOut.length} left out · use all
              </button>
            )}
          </div>
          <textarea
            ref={box}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setActive(true);
            }}
            data-lenis-prevent
            onKeyDown={(e) => {
              if (e.key === "Tab" && !text && idea) {
                e.preventDefault();
                setText(idea);
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                ask();
              }
            }}
            maxLength={PROMPT_MAX}
            rows={1}
            placeholder={dictation.listening ? "Listening… speak to the agent" : idea ? `${idea}  ⇥` : "Tell the agent what you want, or tap the mic and say it…"}
            aria-label="Tell the Kaizora Agent what to make"
            className={`min-w-0 bg-transparent py-1.5 leading-relaxed text-white placeholder:text-gray-400 focus:outline-none resize-none ${hasResult ? "text-[14px] min-h-[36px] lg:max-h-[var(--box-max,none)]" : "px-1 text-[15px] sm:text-[17px] min-h-[120px] sm:min-h-[148px]"} ${open ? "order-1 basis-full" : "flex-1 overflow-hidden whitespace-nowrap text-ellipsis"}`}
          />
          {/* The line between the text and its settings. */}
          <span aria-hidden className={open ? "order-2 basis-full h-px bg-white/[0.06]" : "hidden"} />
          <div className={`flex flex-shrink-0 items-center gap-2 ${open ? "order-4 ml-auto" : "self-start"}`}>
            {/* At rest: what is set (quality and its price first), one tap opens the settings. */}
            {!open && (
              <button
                type="button"
                onClick={() => setActive(true)}
                aria-label={`Settings: ${settingsNow}`}
                title="Type, shape, length and quality"
                className="flex items-center gap-1.5 h-9 px-2 rounded-lg text-[12px] text-gray-400 hover:text-white transition-colors duration-200"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden />
                <span className="hidden md:inline whitespace-nowrap tabular-nums">{settingsNow}</span>
              </button>
            )}
            {/* Always mounted, so its panel survives the bar folding; only the button hides with the bar. */}
            {open && (
              <button
                type="button"
                onClick={() => setBigEditor(true)}
                aria-label="Write in a bigger box"
                title="Write a long prompt in a bigger box"
                // The start screen's box is already big: on a phone, the room goes to Generate.
                className={`${hasResult ? "grid" : "hidden sm:grid"} place-items-center w-9 h-9 rounded-lg border border-white/10 text-gray-300 hover:text-white hover:border-white/20 transition-colors duration-200`}
              >
                <Maximize2 className="w-4 h-4" aria-hidden />
              </button>
            )}
            {!frontDoor && <PromptHistoryButton
              projectId={projectId}
              hidden={!open}
              onPick={(prompt) => {
                setText(prompt.slice(0, PROMPT_MAX));
                setBeforeEnhance(null);
                setActive(true);
              }}
            />}
            {beforeEnhance !== null && !enhancing && open && (
              <button
                type="button"
                onClick={() => { setText(beforeEnhance); setBeforeEnhance(null); }}
                aria-label="Undo enhance"
                title="Back to what you wrote"
                className="grid place-items-center w-9 h-9 rounded-lg border border-white/10 text-gray-300 hover:text-white hover:border-white/20 transition-colors duration-200"
              >
                <Undo2 className="w-4 h-4" aria-hidden />
              </button>
            )}
            <button
              type="button"
              onClick={() => void enhance()}
              disabled={enhancing}
              aria-label="Enhance: the agent writes a pro prompt from your idea"
              title="The agent turns your idea into a pro prompt (ad type, shots, lines, look, sound), using your elements and what worked before"
              className="flex items-center gap-1.5 h-9 px-3 rounded-lg border border-white/10 text-[13px] text-gray-200 hover:text-white hover:border-white/25 disabled:opacity-60 transition-colors duration-200"
            >
              {enhancing ? <Dots /> : <Sparkles className="w-4 h-4" aria-hidden />}
              {open && <span className="hidden sm:inline">{enhancing ? "Writing…" : "Enhance"}</span>}
            </button>
            {dictation.supported && (open || dictation.listening) && (
              <button
                type="button"
                onClick={() => {
                  if (!dictation.listening) setBefore(text);
                  dictation.toggle();
                }}
                aria-pressed={dictation.listening}
                aria-label={dictation.listening ? "Stop listening" : "Speak to the agent"}
                title={dictation.listening ? "Stop listening" : "Speak to the agent"}
                className={`grid place-items-center w-9 h-9 rounded-lg border transition-colors duration-200 ${
                  dictation.listening ? "border-rose-500/60 bg-rose-600/15 text-rose-200" : "border-white/10 text-gray-300 hover:text-white hover:border-white/20"
                }`}
              >
                {dictation.listening ? <MicOff className="w-4 h-4" aria-hidden /> : <Mic className="w-4 h-4" aria-hidden />}
              </button>
            )}
            {open && frontDoor?.credits && <span className="hidden md:flex">{frontDoor.credits}</span>}
            <button
              type="button"
              onClick={() => ask()}
              // On the landing page Generate always answers: a visitor is asked to sign up (Charles 2026-11-21).
              disabled={!frontDoor && !text.trim()}
              aria-label="Generate"
              data-generate
              className={`flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 font-medium text-white disabled:bg-white/[0.06] disabled:text-gray-400 transition-colors duration-200 ${
                hasResult ? "h-9 px-4 text-[13px]" : "h-10 px-5 text-[14px] shadow-[0_6px_24px_rgba(225,29,72,0.35)]"
              }`}
            >
              {/* Said in words on the start screen, phones too (Davis 2026-11-21: "the sooner the user is see the generate button"). */}
              <span className={hasResult ? "hidden sm:inline" : undefined}>Generate</span>
              <ArrowUp className="w-4 h-4" aria-hidden />
            </button>
          </div>
        </div>
      </div>

      {dictation.problem && (
        <p role="status" className="mt-2 text-[12px] text-amber-200">{dictation.problem}</p>
      )}

      {/* Phones: the credits Generate runs on, under the box. */}
      {open && frontDoor?.credits && <div className="md:hidden mt-3 flex justify-center">{frontDoor.credits}</div>}

      {/* Also under a result: one tap turns what is open into that ad type (Charles 2026-11-12). */}
      {open && <AdChips onPick={pickAd} compact={hasResult} />}

      {!hasResult && (
        <div className="mt-12 space-y-14">
          {/* Ad types as picture/video cards, filled with the creator's own versions (an example until they have one). */}
          <AdShowcase active={!hasResult && member} onPick={pickAd} />

          {/* The agent, showcased: what it does, and its real track record for this creator. */}
          <AgentPipeline active={!hasResult && member} />

          {/* Your cast: every element with its sheet. Adding is in the text box and manual settings only (Charles 2026-11-12). */}
          {references.length > 0 && <div>
            <h3 className="mb-3 text-[13px] font-medium text-gray-300">Your elements &amp; characters</h3>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {references.map((r) => (
                <button key={r.id} type="button" onClick={() => openSheet(r.id)} className="group w-28 flex-shrink-0 text-left">
                  <div className="aspect-[3/4] rounded-lg overflow-hidden bg-[#151517] border border-white/[0.08] group-hover:border-white/25 transition-colors duration-200">
                    {r.media_type === "image" && r.preview_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={r.preview_url} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <span className="grid place-items-center w-full h-full text-gray-400">{r.media_type === "audio" ? <Music className="w-5 h-5" /> : <Film className="w-5 h-5" />}</span>
                    )}
                  </div>
                  <p className="mt-1.5 text-[12px] text-white truncate">{nameOf(r)}</p>
                  <p className="text-[11px] text-gray-400">Edit sheet</p>
                </button>
              ))}
            </div>
          </div>}

          {recent.length > 0 && (
            <div>
              <h3 className="mb-3 text-[13px] font-medium text-gray-300">Recent creations</h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {recent.map((p) => (
                  <RecentCard key={p.id} p={p} onBroken={refreshRecent} />
                ))}
              </div>
            </div>
          )}

          {frontDoor?.after}
        </div>
      )}

      {/* Same message, from anywhere down the page: sticks to the bottom once the box above has scrolled away. */}
      {!hasResult && (
        <div
          data-floating-prompt
          aria-hidden={!boxGone}
          className={`sticky bottom-4 z-30 mx-auto mt-6 max-w-2xl transition-[opacity,transform] duration-300 ${
            boxGone ? "opacity-100 translate-y-0" : "pointer-events-none opacity-0 translate-y-3"
          }`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!frontDoor && !text.trim()) return;
              ask();
              if (!frontDoor) boxRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
            }}
            className="flex items-center gap-2 rounded-2xl border border-white/10 bg-[#151517] p-2 pl-2 shadow-[0_12px_40px_rgba(0,0,0,0.6)] hover:border-rose-500/60 transition-colors duration-300"
          >
            <button
              type="button"
              onClick={addElements}
              tabIndex={boxGone ? 0 : -1}
              aria-label="Add Elements & Characters"
              title="Add Elements & Characters"
              className="grid flex-shrink-0 place-items-center w-8 h-8 rounded-lg border border-white/10 text-gray-300 hover:text-white hover:bg-white/[0.06] transition-colors duration-200"
            >
              <Plus className="w-4 h-4" aria-hidden />
            </button>
            <input
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, PROMPT_MAX))}
              tabIndex={boxGone ? 0 : -1}
              placeholder="Tell the agent what you want…"
              aria-label="Tell the Kaizora Agent what to make"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-white placeholder:text-gray-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!frontDoor && !text.trim()}
              tabIndex={boxGone ? 0 : -1}
              aria-label="Generate"
              className="flex flex-shrink-0 items-center gap-1.5 h-9 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-[13px] font-medium text-white disabled:bg-white/[0.06] disabled:text-gray-400 transition-colors duration-200"
            >
              {frontDoor && <span className="hidden sm:inline">Generate</span>}
              <ArrowUp className="w-4 h-4" aria-hidden />
            </button>
          </form>
        </div>
      )}

      {bigEditor && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4" onClick={() => setBigEditor(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="bigprompt-title" onClick={(e) => e.stopPropagation()} className="kz-rise flex w-full max-w-4xl flex-col gap-3 rounded-xl bg-[#161618] border border-white/10 p-5">
            <h3 id="bigprompt-title" className="text-[14px] font-medium text-white">Your prompt</h3>
            <p className="text-[12px] leading-relaxed text-gray-400">
              Write as much as you need, up to {PROMPT_MAX.toLocaleString("en-US")} characters. The agent reads all of it and keeps every
              detail: who is in it, their look and clothes, the product, each shot.
            </p>
            <textarea
              autoFocus
              value={text}
              onChange={(e) => {
                setText(e.target.value.slice(0, PROMPT_MAX));
                setActive(true);
              }}
              data-lenis-prevent
              aria-label="Your prompt for the Kaizora Agent"
              className="h-[60vh] w-full resize-none rounded-lg border border-white/10 bg-black/40 p-3 text-[14px] leading-relaxed text-white placeholder:text-gray-400 focus:outline-none focus:border-white/25"
              placeholder="Tell the agent what you want: the people, what they wear, the product, the shots, the lines…"
            />
            <LengthNote length={text.length} max={PROMPT_MAX} />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setBigEditor(false)} className="h-9 px-4 rounded-lg border border-white/10 text-[13px] text-gray-200 hover:text-white hover:border-white/20">
                Done
              </button>
              <button
                type="button"
                disabled={!text.trim()}
                onClick={() => {
                  setBigEditor(false);
                  ask();
                }}
                className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-[13px] font-semibold text-white disabled:opacity-40"
              >
                Send to the agent
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {newCharacter !== null && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4" onClick={() => !charBusy && setNewCharacter(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="newchar-title" onClick={(e) => e.stopPropagation()} className="kz-rise w-full max-w-lg rounded-xl bg-[#161618] border border-white/10 p-5 space-y-4">
            <h3 id="newchar-title" className="text-[14px] font-medium text-white">New character</h3>
            <p className="text-[12px] leading-relaxed text-gray-400">
              Describe who you need. Kaizora makes an original person (never a real or famous one) as a clean full-body picture and adds it to your
              elements &amp; characters, with its sheet open to name it.
            </p>
            <textarea
              autoFocus
              value={newCharacter}
              disabled={charBusy}
              onChange={(e) => setNewCharacter(e.target.value)}
              rows={7}
              placeholder="e.g. a woman in her 30s, short curly hair, denim jacket, warm smile"
              className="w-full rounded-lg bg-[#111113] border border-white/10 focus:border-white/25 px-3 py-2 text-[13px] text-white placeholder:text-gray-400 focus:outline-none resize-y min-h-20 max-h-[50vh] disabled:opacity-60"
            />
            <LengthNote length={newCharacter.trim().length} max={ELEMENT_DESCRIPTION_MAX} />
            {charError && <p role="alert" className="text-[12px] text-red-300">{charError}</p>}
            <div className="flex items-center justify-end gap-2">
              <span className="mr-auto text-[12px] text-gray-400">{charPrice === null ? "" : charPrice > 0 ? `${charPrice} credits` : "Free now"}</span>
              <button type="button" disabled={charBusy} onClick={() => setNewCharacter(null)} className="h-9 px-3.5 rounded-lg text-[13px] text-gray-300 hover:text-white disabled:opacity-40">Cancel</button>
              <button
                type="button"
                disabled={charBusy || newCharacter.trim().length < 5 || newCharacter.trim().length > ELEMENT_DESCRIPTION_MAX}
                onClick={() => void createCharacter()}
                className="flex items-center gap-2 h-9 px-4 rounded-lg bg-white text-black text-[13px] font-medium hover:bg-gray-200 disabled:opacity-40 transition-colors duration-200"
              >
                {charBusy ? "Making the character…" : "Create character"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}

/** Credits per second of video, from the 10 s price (Charles: the creator sees the cost per second). */
function perSecond(video10s: number): string {
  const v = video10s / 10;
  return `${Number.isInteger(v) ? v : v.toFixed(1)} cr/s`;
}

/** Budget / Standard / Premium, each with its credits per second of video (and per image). */
function QualitySwitch({ value, onChange, prices }: { value: QualityTier; onChange: (q: QualityTier) => void; prices: Prices | null }) {
  return (
    <div role="radiogroup" aria-label="Quality" className="flex items-center gap-0.5 p-0.5 rounded-lg border border-white/10">
      {QUALITY_TIERS.map((tier) => {
        const on = tier === value;
        const p = prices?.[tier];
        const cost = p ? (p.video10s > 0 ? perSecond(p.video10s) : "free now") : null;
        return (
          <button
            key={tier}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(tier)}
            title={`${QUALITY_INFO[tier].summary}${p ? ` · video: ${perSecond(p.video10s)} (${p.video10s} credits for 10 s) · image: ${p.image} credits` : ""}`}
            className={`flex items-baseline gap-1.5 h-7 px-2.5 rounded-md whitespace-nowrap transition-colors duration-200 ${
              on ? "bg-white/[0.12] text-white" : "text-gray-400 hover:text-white"
            }`}
          >
            <span className="self-center text-[12px] font-medium">{QUALITY_INFO[tier].label}</span>
            {cost && <span className="self-center text-[10px] tabular-nums text-gray-400">{cost}</span>}
          </button>
        );
      })}
    </div>
  );
}
