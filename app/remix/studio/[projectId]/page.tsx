"use client";

// Remix Canvas (beta): the reference-driven studio.
//   /remix/studio/new?asset=<id>             start from a library asset
//   /remix/studio/new?from=decision-layer    start from a Decision Layer hand-off
//   /remix/studio/new                        start blank (upload references)
//   /remix/studio/<projectId>                open a project
// Decision Layer opens /remix/studio/regenerate/new, which now redirects here
// (?from=decision-layer). The classic studio (/remix/studio/regenerate/<assetId>) is switched off and redirects here.

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, AlertCircle, PanelLeft, X } from "lucide-react";
import { friendlyFailure } from "@/lib/remix/friendlyFailure";
import Dots from "./Dots";
import { supabase } from "@/lib/supabaseClient";
import { activeWorkspace } from "@/lib/enterprise/workspaceClient";
import { remixFetch } from "@/lib/remix/clientApi";
import { showGlobalToast } from "@/lib/globalToast";
import ReferenceStack, { ADD_ELEMENTS_EVENT, OPEN_LIBRARY_EVENT } from "./ReferenceStack";
import ElementsLibrary from "./ElementsLibrary";
import VaultPicker, { OPEN_VAULT_EVENT } from "./VaultPicker";
import type { QualityTier } from "@/lib/remix/qualityRules";
import { clearPending, readPending, type LandingPending } from "@/lib/landingPending";
import { forgetVisitorPhotos, loadVisitorPhotos } from "@/lib/visitorPhotos";

/** How long the studio waits for a visitor's photos to be added before leaving the prompt in the box. */
const PHOTO_WAIT_MS = 3 * 60 * 1000;
import { readPrefs, readQuality, savePrefs, saveQuality } from "./studioChoices";
import NarrationBar from "./NarrationBar";
import AgentChat, { AGENT_ASK_EVENT, AGENT_HIDE_EVENT, AGENT_RESTORE_EVENT } from "./AgentChat";
import { HAND_OFF_AUTO_FIX } from "@/lib/remix/agentChatRules";
import { LIPS_WAIT_MS, lipsFixed, lipsPendingKey, oneFinishedVideo, syncsAfterRemake } from "@/lib/remix/handOffSyncRules";
import AgentPrompt, { AGENT_ENHANCE_EVENT, type Prefs } from "./AgentPrompt";
import CharacterSheet from "./CharacterSheet";
import StudioNav from "./StudioNav";
import ProjectTitle from "./ProjectTitle";
import StudioBackdrop, { STAGE_BG } from "./StudioBackdrop";
import IntentPanel from "./IntentPanel";
import CanvasView from "./CanvasView";
import { SELECT_VERSION_EVENT } from "./ToolKit";
import VersionList from "./VersionList";
import {
  TERMINAL_JOB_STATUSES,
  type BlueprintInput,
  type Job,
  type Project,
  type Reference,
  type VersionDetail,
  type VersionNode,
} from "./types";

const POLL_MS = 5000;
/** The project this tab just made from a Decision Layer hand-off (its fix starts by itself, once). */
const AUTO_FIX_KEY = "kaizora_remix_autofix";
/** The project a Decision Layer hand-off already became (sessionStorage), so it is never made twice. */
const HAND_OFF_DONE_KEY = "kaizora_remix_session_project";
/** A hand-off's files name it: each plan uploads them under a new time stamp. */
const handOffKey = (assets: unknown): string =>
  JSON.stringify((Array.isArray(assets) ? assets : []).map((a) => (a && typeof a === "object" ? String((a as { storagePath?: unknown }).storagePath ?? "") : "")));
const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
/** The project last open in the studio, per creator: the navbar's Remix Studio link goes back to it. */
const LAST_PROJECT_KEY = "kaizora_remix_last_project";
/** How long a project counts as the one being worked on. */
const RESUME_MS = 7 * 24 * 60 * 60 * 1000;
function lastProject(userId: string): string | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(LAST_PROJECT_KEY) ?? "null") as { id?: string; userId?: string; at?: number } | null;
    return saved?.id && saved.userId === userId && Date.now() - (saved.at ?? 0) < RESUME_MS ? saved.id : null;
  } catch {
    return null;
  }
}

export default function RemixCanvasRoute() {
  // useSearchParams needs a Suspense boundary in the App Router.
  return (
    <Suspense fallback={<main className="min-h-screen bg-black" />}>
      <RemixCanvasPage />
    </Suspense>
  );
}

function RemixCanvasPage() {
  const params = useParams();
  const search = useSearchParams();
  const router = useRouter();
  const projectId = params?.projectId as string;

  const [userId, setUserId] = useState<string | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [references, setReferences] = useState<Reference[]>([]);
  const [versions, setVersions] = useState<VersionNode[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<string | null>(null);
  const [detail, setDetail] = useState<VersionDetail | null>(null);
  // Bumped when the assistant changes the selected result, so it is loaded again.
  const [detailTick, setDetailTick] = useState(0);
  // Clean stage: the elements panel is a drawer, closed until it is needed (wide screens).
  const [panelOpen, setPanelOpen] = useState(false);
  const advancedRef = useRef<HTMLDetailsElement>(null);
  // Type / Shape / Length set by hand above the prompt (Auto when unset), remembered on this device
  // (and set on the landing page too, before sign-up: studioChoices.ts).
  const [prefs, setPrefsState] = useState<Prefs>(() => (typeof window !== "undefined" ? readPrefs() : {}));
  const setPrefs = (p: Prefs) => {
    setPrefsState(p);
    savePrefs(p);
  };
  useEffect(() => {
    const open = () => setPanelOpen(true);
    window.addEventListener(ADD_ELEMENTS_EVENT, open);
    return () => window.removeEventListener(ADD_ELEMENTS_EVENT, open);
  }, []);
  const [job, setJob] = useState<Job | null>(null);
  // One finished video per lip sync hand-off (lib/remix/handOffSyncRules.ts, Charles 2026-11-26): the remake
  // is held back while the lip sync tool redraws its mouths, and the fixed copy takes its place.
  const [lipsPendingSince, setLipsPendingSince] = useState<number | null>(null);
  const syncHandOff = syncsAfterRemake(project?.source, project?.initial_instruction);
  const fixingLips = syncHandOff && lipsPendingSince !== null && !lipsFixed(versions);
  const shownVersions = syncHandOff ? oneFinishedVideo(versions, fixingLips) : versions;
  const holdLips = useCallback(
    (on: boolean) => {
      const since = on ? Date.now() : null;
      setLipsPendingSince(since);
      try {
        if (since) window.localStorage.setItem(lipsPendingKey(projectId), String(since));
        else window.localStorage.removeItem(lipsPendingKey(projectId));
      } catch {}
    },
    [projectId],
  );
  // Not there in time (the lip sync failed on fal): the remake shows after all.
  useEffect(() => {
    if (lipsPendingSince === null) return;
    const timer = window.setTimeout(() => holdLips(false), Math.max(0, lipsPendingSince + LIPS_WAIT_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [lipsPendingSince, holdLips]);
  // The fixed copy is in: this browser's note isn't needed any more.
  useEffect(() => {
    if (!lipsFixed(versions)) return;
    try {
      window.localStorage.removeItem(lipsPendingKey(projectId));
    } catch {}
  }, [versions, projectId]);
  // Nothing made and nothing running: the prompt sits in the middle of the stage.
  const emptyStage = versions.length === 0 && !(job && !["done", "failed", "cancelled"].includes(job.status));
  // The floating bar (prompt + the agent's thread) is measured, and the canvas and the versions
  // column end above it: whatever its height, nothing sits behind it (Charles 2026-11-13:
  // "See how things are stacking in the canvas").
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [dockRoom, setDockRoom] = useState(DOCK_ROOM_DEFAULT);
  useEffect(() => {
    if (!dock || emptyStage) return;
    const measure = () => {
      // From the top of what is in it: on a very short screen the bar alone can be taller than the dock's limit.
      const box = dock.getBoundingClientRect();
      const top = dock.firstElementChild?.getBoundingClientRect().top ?? box.top;
      setDockRoom(Math.ceil(box.bottom - Math.min(box.top, top)) + DOCK_GAP);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(dock);
    if (dock.lastElementChild) watch.observe(dock.lastElementChild);
    // The agent's thread comes and goes inside it.
    const thread = new MutationObserver(measure);
    thread.observe(dock, { childList: true });
    return () => {
      watch.disconnect();
      thread.disconnect();
    };
  }, [dock, emptyStage]);
  const [seed, setSeed] = useState<{ input: Partial<BlueprintInput>; parentVersionId: string | null; key: number } | null>(null);
  // A pre-fill (Make changes, Decision Layer) opens the panel, where Manual settings live.
  const prefill = (next: { input: Partial<BlueprintInput>; parentVersionId: string | null; key: number }) => {
    setSeed(next);
    setPanelOpen(true);
  };
  const [error, setError] = useState<string | null>(null);
  // A Decision Layer hand-off is fixed automatically on arrival (Charles 2026-11-10:
  // "the agent can automatically fix it when it arrives"). The project just made
  // from one is remembered for this tab, so its fix goes to the agent once, with
  // no click; a reload later never sends it again.
  const [autoFixId, setAutoFixId] = useState<string | null>(() => {
    try {
      return typeof window === "undefined" ? null : window.sessionStorage.getItem(AUTO_FIX_KEY);
    } catch {
      return null;
    }
  });
  const autoStart = autoFixId !== null && autoFixId === projectId;
  const [autoFix, setAutoFix] = useState<string | null>(null);
  const autoFixSent = useRef(false);
  // Budget / Standard / Premium, remembered on this device (studioChoices.ts).
  const [quality, setQualityState] = useState<QualityTier>(readQuality);
  const setQuality = (q: QualityTier) => {
    setQualityState(q);
    saveQuality(q);
  };
  // What a visitor started on the landing page before signing up (lib/landingPending.ts): carried out once,
  // in the first empty project the studio opens for them.
  const [landingStart, setLandingStart] = useState<LandingPending | null>(null);
  const landingDone = useRef(false);
  // A visitor's photos being added before their prompt is sent: how many elements there are, and the wait.
  const referenceCount = useRef(0);
  const photoWait = useRef<{ want: number; carryOut: (sendNow: boolean) => void } | null>(null);
  const [dropping, setDropping] = useState(false);
  const creating = useRef(false);
  // The shown version lags the selected one while its detail loads.
  const loadingDetail = selectedVersion !== null && detail?.version.id !== selectedVersion;

  // ── Auth ─────────────────────────────────────────────────
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (!data.user) {
        router.push(`/login?redirectTo=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        return;
      }
      // Working for an Enterprise workspace: its projects, uploads and credits (the server checks the role).
      const workspace = activeWorkspace();
      setUserId(workspace && workspace.role !== "owner" ? workspace.ownerId : data.user.id);
    });
  }, [router]);

  // ── Create a project (/remix/studio/new) ─────────────────
  // State is only set in the promise callbacks (never synchronously), so this
  // is safe to start from an effect.
  const createProject = useCallback(
    (body: Record<string, unknown>) => {
      if (creating.current) return;
      creating.current = true;
      remixFetch<{ project: Project; skipped?: Array<{ name: string | null; reason: string }> }>(
        "/api/remix/projects",
        { body },
      ).then(
        (res) => {
          if (res.skipped?.length) {
            showGlobalToast("error", `${res.skipped.length} file(s) skipped: ${res.skipped[0].reason}`);
          }
          if (body.source === "decision_layer") {
            try {
              window.sessionStorage.setItem(AUTO_FIX_KEY, res.project.id);
              // One hand-off, one project: coming back to it (Back, a reload) opens this one again.
              const key = handOffKey((body.decisionLayer as { uploadedAssets?: unknown } | undefined)?.uploadedAssets);
              window.sessionStorage.setItem(HAND_OFF_DONE_KEY, JSON.stringify({ key, projectId: res.project.id }));
            } catch {}
            setAutoFixId(res.project.id);
          }
          router.replace(`/remix/studio/${res.project.id}`);
        },
        (err) => {
          creating.current = false;
          setError(err instanceof Error ? err.message : "Could not start the project.");
        },
      );
    },
    [router],
  );

  // A Decision Layer hand-off goes straight into a project, with no page in between (Charles
  // 2026-11-17: "The original decision layer didn't have an extra page asking about ownership it just
  // sent it over to the remix studio with the prompt"). The files are the creator's own uploads.
  const startFromDecisionLayer = useCallback(() => {
    let session: Record<string, unknown> | null = null;
    try {
      session = JSON.parse(sessionStorage.getItem("kaizora_remix_session") || "null");
    } catch {
      session = null;
    }
    if (!session) {
      // Not synchronously: this runs from an effect.
      setTimeout(() => setError("The Decision Layer hand-off has expired. Start again from Decision Layer."), 0);
      return;
    }
    try {
      const done = JSON.parse(sessionStorage.getItem(HAND_OFF_DONE_KEY) || "null") as { key?: string; projectId?: string } | null;
      if (done?.projectId && done.key === handOffKey(session.uploadedAssets)) {
        router.replace(`/remix/studio/${done.projectId}`);
        return;
      }
    } catch {}
    createProject({
      source: "decision_layer",
      rightsConfirmed: true,
      decisionLayer: {
        uploadedAssets: session.uploadedAssets,
        firstPrompt: session.firstPrompt,
        remixPlan: session.remixPlan,
        remakeBrief: session.remakeBrief,
        suggestedPrice: session.suggestedPrice,
        evaluation: session.evaluation,
      },
    });
  }, [createProject, router]);

  useEffect(() => {
    if (!userId || projectId !== "new") return;
    const assetId = search.get("asset");
    // The navbar link: the project being worked on, when there is one.
    const resume = search.get("resume") ? lastProject(userId) : null;
    if (resume) router.replace(`/remix/studio/${resume}?resumed=1`);
    else if (assetId) createProject({ source: "library", sourceAssetId: assetId });
    else if (search.get("from") === "decision-layer") startFromDecisionLayer();
    else createProject({ source: "upload", reuseBlank: true });
  }, [userId, projectId, search, createProject, startFromDecisionLayer, router]);

  // Opened by the navbar's Remix Studio link (the last project), not by a link to this one.
  const resumed = search.get("resumed") === "1";

  // ── Load a project ───────────────────────────────────────
  const loadProject = useCallback(async () => {
    const res = await remixFetch<{ project: Project; references: Reference[]; activeJob: Job | null }>(
      `/api/remix/projects/${projectId}`,
    );
    setProject(res.project);
    setReferences(res.references);
    return res;
  }, [projectId]);

  // ── Analysis is automatic (the server starts it when a reference is added).
  // Follow it live, and start any the server never began (older projects, other
  // entry points): a reference still pending after 20 s, or one whose analysis
  // failed, is analysed once more here — the creator never has to press anything.
  const kicked = useRef(new Set<string>());
  const pollsLeft = useRef(0);
  const [retried, setRetried] = useState<string[]>([]);
  const analysing = references.some(
    (r) => r.dna_status === "pending" || r.dna_status === "analyzing" || (r.dna_status === "failed" && !retried.includes(r.id)),
  );
  useEffect(() => {
    if (!analysing) return;
    pollsLeft.current = 60; // up to 3 minutes of following
    const now = Date.now();
    for (const r of references) {
      const age = r.created_at ? now - new Date(r.created_at).getTime() : Infinity;
      const stuck = (r.dna_status === "pending" && age > 20_000) || r.dna_status === "failed";
      if (stuck && !kicked.current.has(r.id)) {
        kicked.current.add(r.id);
        void remixFetch(`/api/remix/projects/${projectId}/references/${r.id}/analyze`, { method: "POST" })
          .catch(() => undefined)
          .finally(() => {
            setRetried((ids) => [...ids, r.id]);
            void loadProject().catch(() => undefined);
          });
      }
    }
    const timer = setInterval(() => {
      if (pollsLeft.current-- <= 0) return clearInterval(timer);
      void loadProject().catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [analysing, references, projectId, loadProject]);

  const loadVersions = useCallback(async () => {
    const res = await remixFetch<{ versions: VersionNode[] }>(`/api/remix/projects/${projectId}/versions`);
    setVersions(res.versions);
    return res.versions;
  }, [projectId]);

  // A tool still running on the server (a lip sync takes minutes, Charles 2026-11-21: "It sent over the
  // request but failed to fetch"): the canvas looks for its new version every 10 s for up to 15 minutes,
  // and opens it when it arrives.
  const watching = useRef(false);
  const watchForToolVersion = useCallback(() => {
    if (watching.current) return;
    watching.current = true;
    void (async () => {
      try {
        const before = new Set(flattenVersions(await loadVersions()).map((x) => x.id));
        for (let i = 0; i < 90; i++) {
          await new Promise((r) => setTimeout(r, 10_000));
          const added = flattenVersions(await loadVersions().catch(() => [])).find((x) => !before.has(x.id));
          if (added) {
            setSelectedVersion(added.id);
            showGlobalToast("success", "It's done: the new version is open on the canvas.");
            window.dispatchEvent(new Event("credits-updated"));
            return;
          }
        }
      } catch {
        // Nothing to show: asking the agent again finds it.
      } finally {
        watching.current = false;
      }
    })();
  }, [loadVersions]);

  // A tool made a new version (captions burned in, an upscale, a dub, a cleaned voice): it joins the
  // list and opens on the canvas, like a generation (Charles 2026-11-16).
  useEffect(() => {
    const onSelect = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (!id) return;
      void loadVersions()
        .then(() => setSelectedVersion(id))
        .catch(() => undefined);
    };
    window.addEventListener(SELECT_VERSION_EVENT, onSelect);
    return () => window.removeEventListener(SELECT_VERSION_EVENT, onSelect);
  }, [loadVersions]);

  useEffect(() => {
    if (!userId || projectId === "new") return;
    (async () => {
      try {
        const { project: p, activeJob } = await loadProject();
        try {
          window.localStorage.setItem(LAST_PROJECT_KEY, JSON.stringify({ id: p.id, userId, at: Date.now() }));
        } catch {}
        // Resume live progress for a job started before the page was (re)opened.
        if (activeJob) setJob(activeJob);
        const v = await loadVersions();
        // A link to one version ("Your joined video is ready") opens that one, else the newest.
        const linked = new URLSearchParams(window.location.search).get("version");
        const latest = flattenVersions(v).find((x) => x.id === linked)?.id ?? lastVersion(v);
        if (latest) setSelectedVersion(latest);
        // Reopened while the remake's lips were being fixed: keep it held back and watch for the fixed copy.
        if (syncsAfterRemake(p.source, p.initial_instruction) && v.length && !lipsFixed(v)) {
          let since = 0;
          try {
            since = Number(window.localStorage.getItem(lipsPendingKey(p.id))) || 0;
          } catch {}
          if (since && Date.now() - since < LIPS_WAIT_MS) {
            setLipsPendingSince(since);
            watchForToolVersion();
          }
        }
        const started = v.length === 0 && !activeJob && p.source !== "decision_layer" ? readPending(window.localStorage) : null;
        // Just arrived from the Decision Layer with nothing made yet: the agent starts the fix itself.
        if (autoStart && p.source === "decision_layer" && v.length === 0 && !activeJob) {
          setAutoFix(p.initial_instruction || HAND_OFF_AUTO_FIX);
        } else if (started && (started.text || started.library)) {
          // Started on the landing page: taken once, so a reload never sends it again.
          clearPending(window.localStorage);
          setLandingStart(started);
        } else if (p.initial_instruction) {
          prefill({ input: { instruction: p.initial_instruction }, parentVersionId: null, key: Date.now() });
        }
      } catch (err) {
        // The project the navbar went back to is gone (deleted): a fresh one instead of an error.
        if (resumed) {
          try {
            window.localStorage.removeItem(LAST_PROJECT_KEY);
          } catch {}
          router.replace("/remix/studio/new");
          return;
        }
        setError(err instanceof Error ? err.message : "Could not open this project.");
      }
    })();
  }, [userId, projectId, loadProject, loadVersions, autoStart, resumed, router, watchForToolVersion]);

  // Sent once the project (and so the agent) is on the page. If the agent can't take it,
  // the words come back into the prompt box to send by hand.
  useEffect(() => {
    if (!autoFix || !project || autoFixSent.current) return;
    autoFixSent.current = true;
    try {
      window.sessionStorage.removeItem(AUTO_FIX_KEY);
    } catch {}
    window.dispatchEvent(new CustomEvent(AGENT_ASK_EVENT, { detail: autoFix }));
  }, [autoFix, project]);

  // The landing page's start, once the agent and the prompt bar are on the page: Generate goes to the agent
  // (Davis 2026-11-21: "the sooner the user is see the generate button… the better"), Enhance writes the
  // prompt up, anything else waits in the box; Elements opens the library.
  useEffect(() => {
    if (!landingStart || !project || landingDone.current) return;
    landingDone.current = true;
    const { text, send, enhance, library, photos } = landingStart;
    const carryOut = (sendNow: boolean) => {
      if (text) {
        const event = sendNow && send ? AGENT_ASK_EVENT : sendNow && enhance ? AGENT_ENHANCE_EVENT : AGENT_RESTORE_EVENT;
        window.dispatchEvent(new CustomEvent(event, { detail: text }));
      }
      if (library) window.dispatchEvent(new CustomEvent(OPEN_LIBRARY_EVENT));
    };
    if (!photos) return carryOut(true);
    // The photos the visitor added before signing up (lib/visitorPhotos.ts) become the project's elements
    // first (the rights question comes with them, as for any upload); the prompt goes once they're in.
    void loadVisitorPhotos().then((files) => {
      if (!files.length) return carryOut(true);
      void forgetVisitorPhotos();
      const wait = { want: referenceCount.current + files.length, carryOut };
      photoWait.current = wait;
      window.dispatchEvent(new CustomEvent(ADD_ELEMENTS_EVENT, { detail: files }));
      // Not all in after three minutes (the rights question unanswered, a photo refused): nothing is
      // sent unseen; the prompt waits in the box for Generate.
      window.setTimeout(() => {
        if (photoWait.current !== wait) return;
        photoWait.current = null;
        carryOut(false);
      }, PHOTO_WAIT_MS);
    });
  }, [landingStart, project]);

  // The visitor's photos are in: the prompt goes now.
  useEffect(() => {
    referenceCount.current = references.length;
    const wait = photoWait.current;
    if (wait && references.length >= wait.want) {
      photoWait.current = null;
      wait.carryOut(true);
    }
  }, [references]);

  // ── Selected version detail ──────────────────────────────
  useEffect(() => {
    if (!selectedVersion) return;
    remixFetch<VersionDetail>(`/api/remix/projects/${projectId}/versions/${selectedVersion}`)
      .then(setDetail)
      .catch((err) => showGlobalToast("error", err instanceof Error ? err.message : "Could not load the version."));
  }, [projectId, selectedVersion, detailTick]);

  // ── Live job progress: Realtime, with polling as a fallback ──
  const jobId = job?.id;
  const jobTerminal = job ? TERMINAL_JOB_STATUSES.has(job.status) : true;
  useEffect(() => {
    if (!jobId || jobTerminal) return;
    let stopped = false;

    const finish = async (status: string) => {
      if (stopped || !TERMINAL_JOB_STATUSES.has(status)) return;
      stopped = true;
      const res = await remixFetch<{ job: Job; version: { id: string } | null }>(`/api/remix/jobs/${jobId}`);
      setJob(res.job);
      // Credits settled (and any unused part refunded): the balance updates now.
      window.dispatchEvent(new Event("credits-updated"));
      await loadVersions();
      if (res.version) setSelectedVersion(res.version.id);
      if (res.job.status === "failed") showGlobalToast("error", friendlyFailure(res.job.status_detail));
      // Stopped: a render already made is saved a moment later; look for it for a short while.
      if (res.job.status === "cancelled") {
        void (async () => {
          const before = new Set(flattenVersions(await loadVersions()).map((x) => x.id));
          for (let i = 0; i < 12; i++) {
            await new Promise((r) => setTimeout(r, 10_000));
            const added = flattenVersions(await loadVersions()).find((x) => !before.has(x.id));
            if (added) {
              setSelectedVersion(added.id);
              showGlobalToast("success", "Kept the video that was already made.");
              return;
            }
          }
        })();
      }
      // Campaign sets queue several jobs: follow the next one still running.
      const { activeJob } = await loadProject();
      if (activeJob && activeJob.id !== jobId) setJob(activeJob);
    };

    const channel = supabase
      .channel(`remix-job-${jobId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "remix_jobs", filter: `id=eq.${jobId}` },
        (payload) => {
          const next = payload.new as Job;
          setJob((j) => (j ? { ...j, ...next } : next));
          void finish(next.status);
        },
      )
      .subscribe();

    const poll = setInterval(async () => {
      try {
        const res = await remixFetch<{ job: Job }>(`/api/remix/jobs/${jobId}`);
        setJob(res.job);
        await finish(res.job.status);
      } catch {
        /* keep polling */
      }
    }, POLL_MS);

    return () => {
      stopped = true;
      clearInterval(poll);
      supabase.removeChannel(channel);
    };
  }, [jobId, jobTerminal, loadVersions, loadProject]);

  // ── Render ───────────────────────────────────────────────
  if (error) {
    return (
      <main className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div role="alert" className="text-center space-y-3 max-w-sm">
          <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
          <p className="text-sm">{error}</p>
          <button type="button" onClick={() => router.push("/remix")} className="text-xs text-gray-400 hover:text-white">
            Back to Remix
          </button>
        </div>
      </main>
    );
  }

  if (!project || !userId) {
    return (
      <main className="min-h-screen bg-black text-white flex items-center justify-center">
        <Dots size="lg" label="Loading" />
      </main>
    );
  }

  const jobRunning = Boolean(job && !TERMINAL_JOB_STATUSES.has(job.status));

  return (
    // Full screen: no site footer, and the side panel takes the navbar's place (lib/remix/studioPaths.ts hasSidePanel).
    <main
      className={`fixed inset-x-0 bottom-0 top-14 lg:top-0 z-30 overflow-y-auto lg:overflow-hidden text-white flex flex-col lg:flex-row transition-[padding] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]`}
      style={{ background: STAGE_BG }}
      // Drop photos, videos or audio anywhere: they become elements and characters.
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDropping(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDropping(false);
        window.dispatchEvent(new CustomEvent(ADD_ELEMENTS_EVENT, { detail: Array.from(e.dataTransfer.files) }));
      }}
    >
      <StudioBackdrop />
      <ElementsLibrary projectId={project.id} userId={userId} references={references} onChange={() => loadProject().then(() => undefined)} />
      <VaultPicker projectId={project.id} userId={userId} references={references} onChange={() => loadProject().then(() => undefined)} />
      <CharacterSheet projectId={project.id} references={references} onSaved={() => loadProject().then(() => undefined)} />
      {dropping && (
        <div aria-hidden className="pointer-events-none fixed inset-3 z-50 rounded-[32px] border-2 border-dashed border-rose-400/60 bg-rose-500/[0.06] grid place-items-center">
          <p className="text-lg font-semibold text-white">Drop to add elements &amp; characters</p>
        </div>
      )}
      <StudioNav
        onHome={() => (emptyStage ? undefined : router.push("/remix/studio/new"))}
        panelOpen={panelOpen}
        onVault={() => window.dispatchEvent(new CustomEvent(OPEN_VAULT_EVENT))}
        onAdvanced={() => {
          // A second click closes it again.
          if (panelOpen) {
            setPanelOpen(false);
            return;
          }
          setPanelOpen(true);
          const d = advancedRef.current;
          if (d) {
            d.open = true;
            setTimeout(() => d.scrollIntoView({ behavior: "smooth", block: "start" }), 320);
          }
        }}
      />
      <div className="relative z-10 flex flex-col flex-1 min-w-0 lg:min-h-0">
      <header className="relative z-10 flex items-center gap-3 px-5 h-14 flex-shrink-0">
        {/* Back to where the creator came from (or the Remix home when opened directly). */}
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? router.back() : router.push("/remix"))}
          aria-label="Back"
          className="lg:hidden flex items-center gap-1 pl-1.5 pr-3 h-8 rounded-lg border border-white/10 text-xs text-gray-300 hover:text-white hover:border-white/20 transition-colors duration-200"
        >
          <ChevronLeft className="w-4 h-4" />
          Back
        </button>
        <span className="hidden sm:flex items-center gap-2 whitespace-nowrap text-[13px] text-gray-400">
          Remix Studio
        </span>
        <span className="hidden sm:inline text-gray-400" aria-hidden>/</span>
        <ProjectTitle
          title={project.title}
          onRename={async (title) => {
            try {
              const res = await remixFetch<{ project: Project }>(`/api/remix/projects/${project.id}`, { method: "PATCH", body: { title } });
              setProject((p) => (p ? { ...p, title: res.project.title } : p));
            } catch (err) {
              showGlobalToast("error", err instanceof Error ? err.message : "Could not rename.");
            }
          }}
        />
        <button
          type="button"
          onClick={() => setPanelOpen((v) => !v)}
          aria-expanded={panelOpen}
          aria-controls="studio-panel"
          className={`hidden flex-shrink-0 items-center gap-1.5 h-8 px-3 rounded-lg border text-xs transition-colors duration-200 ${panelOpen ? "border-white/25 bg-white/[0.08] text-white" : "border-white/10 text-gray-300 hover:text-white hover:border-white/20"}`}
        >
          <PanelLeft className="w-3.5 h-3.5" aria-hidden />
          Elements &amp; Characters
          {references.length > 0 && <span className="tabular-nums opacity-70">{references.length}</span>}
        </button>
      </header>

      <div
        className={`relative z-10 flex-1 min-h-0 grid grid-cols-1 pb-24 lg:px-3 lg:pb-3 transition-[grid-template-columns,gap] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          panelOpen ? "lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-3" : "lg:grid-cols-[0px_minmax(0,1fr)] lg:gap-0"
        }`}
      >
        {/* Floating glass: the controls sit over the stage, never boxed in. */}
        {/* Closed: hidden on wide screens but still mounted, so adding files from the prompt bar works. */}
        <aside
          id="studio-panel"
          className={`p-4 lg:rounded-xl bg-[#111113] lg:border lg:border-white/[0.08] lg:overflow-y-auto space-y-6 ${
            panelOpen ? "" : "lg:invisible lg:p-0 lg:overflow-hidden"
          }`}
          data-lenis-prevent
        >
          {/* Charles 2026-11-10: "once this is open in the side panel, I can't remove it." */}
          {/* Pinned to the top corner, so it stays reachable however far the panel is scrolled. */}
          <div className="hidden lg:flex sticky top-0 z-20 h-0 -mb-6 justify-end">
            <button
              type="button"
              onClick={() => setPanelOpen(false)}
              aria-label="Close the side panel"
              title="Close"
              data-close-panel
              className="-mt-1 -mr-1 grid place-items-center w-7 h-7 rounded-lg bg-[#111113] text-gray-400 hover:text-white hover:bg-[#1d1d20] transition-colors duration-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <ReferenceStack projectId={project.id} userId={userId} references={references} onChange={() => loadProject().then(() => undefined)} />
          {project.initial_plan && (
            <details className="p-2 text-[11px] text-gray-400">
              <summary className="cursor-pointer text-gray-300">Decision Layer remix plan</summary>
              <p className="mt-2 whitespace-pre-wrap">{project.initial_plan}</p>
            </details>
          )}
          {project.decision_layer_pricing && (
            <p className="p-2 text-[11px] text-gray-400">
              Decision Layer suggested listing price:{" "}
              <span className="text-gray-200 tabular-nums">
                {[
                  project.decision_layer_pricing.suggested_price !== null ? `$${project.decision_layer_pricing.suggested_price.toFixed(2)}` : null,
                  project.decision_layer_pricing.honest_low !== null ? `low $${project.decision_layer_pricing.honest_low.toFixed(2)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              . Kept with the remix when you save it, as a suggestion for listing. It is not a credit charge.
            </p>
          )}
          {/* Set it up by hand instead; opens by itself for a pre-fill (Make changes, Decision Layer). */}
          <details ref={advancedRef} key={seed?.key ?? 0} open={seed ? true : undefined} className="group">
            <summary className="cursor-pointer list-none flex items-center justify-between rounded-xl bg-white/[0.02] px-3 py-2.5 text-xs text-gray-300 hover:text-white transition-colors">
              Advanced
              <span className="text-gray-400 group-open:rotate-45 transition-transform" aria-hidden>+</span>
            </summary>
            <div className="pt-3">
              {/* Remounts on a new pre-fill so the panel starts from it. */}
              <IntentPanel
                key={seed?.key ?? 0}
                projectId={project.id}
                userId={userId}
                seed={seed}
                busy={jobRunning}
                references={references}
                onJobStarted={setJob}
                quality={quality}
                extra={<NarrationBar projectId={project.id} onAdded={() => void loadProject()} />}
              />
            </div>
          </details>
        </aside>

        <section
          aria-label="Canvas"
          className="order-first lg:order-none relative lg:min-h-0 lg:overflow-hidden flex flex-col"
          style={{ "--dock-room": `${dockRoom}px`, "--versions-max": `calc(100% - ${dockRoom}px - 4.5rem)` } as React.CSSProperties}
        >
          {/* The canvas ends where the floating bar starts (its measured height), and leaves room beside the versions column: nothing hides behind them. */}
          {/* A click on the canvas folds the agent's thread away, so the result gets the whole stage back.
              On the click, not the press: the canvas grows when the thread goes, and a button that moved mid-click would lose it. */}
          <div
            data-canvas-scroll
            className={`lg:flex-1 lg:min-h-0 lg:overflow-y-auto ${emptyStage ? "" : "lg:mb-[var(--dock-room)] lg:transition-[margin] lg:duration-200 lg:ease-out motion-reduce:transition-none"} ${versions.length ? "lg:pl-24" : ""}`}
            data-lenis-prevent
            onClick={() => window.dispatchEvent(new Event(AGENT_HIDE_EVENT))}
          >
          <CanvasView
            projectId={projectId}
            versions={flattenVersions(versions)}
            job={job}
            fixingLips={fixingLips}
            detail={detail}
            loadingDetail={loadingDetail}
            onMakeChanges={() => {
              if (!detail?.refineInput) return;
              prefill({ input: detail.refineInput, parentVersionId: detail.version.id, key: Date.now() });
            }}
            onSave={async () => {
              if (!selectedVersion) return null;
              try {
                const res = await remixFetch<{ assetId: string; listable: boolean; blockReasons: string[]; stemsSaved?: number | null }>(
                  `/api/remix/projects/${project.id}/versions/${selectedVersion}/save`,
                  { method: "POST" },
                );
                setDetail((d) => (d ? { ...d, version: { ...d.version, saved_asset_id: res.assetId } } : d));
                await loadVersions();
                return { listable: res.listable, blockReasons: res.blockReasons, stemsSaved: res.stemsSaved };
              } catch (err) {
                showGlobalToast("error", err instanceof Error ? err.message : "Could not save.");
                return null;
              }
            }}
            onRename={async (label) => {
              if (!selectedVersion) return;
              try {
                await remixFetch(`/api/remix/projects/${project.id}/versions/${selectedVersion}`, { method: "PATCH", body: { label } });
                await loadVersions();
                setDetail((d) => (d ? { ...d, version: { ...d.version, label } } : d));
              } catch (err) {
                showGlobalToast("error", err instanceof Error ? err.message : "Could not rename.");
              }
            }}
          />
          </div>
          {/* The front door: elements, what to make, and the quality — the agent does the work. */}
          {/* The prompt bar floats over the stage (wide screens); stacked under it on phones. */}
          <div
            ref={setDock}
            data-dock
            className={`px-3 pt-3 pb-2 lg:absolute lg:inset-x-0 lg:z-20 ${
              emptyStage
                ? "lg:inset-y-0 lg:overflow-y-auto lg:px-6 lg:pt-[7vh] lg:pb-10"
                : // Never taller than the stage minus room for the result: the agent's thread gives way first
                  // (it scrolls), and with the thread showing on a short screen the text box opens less far.
                  "lg:p-0 lg:bottom-4 lg:flex lg:flex-col lg:justify-end lg:max-h-[max(calc(100%-13.5rem),14.5rem)] lg:has-[[data-thread-line]]:[--box-max:max(58px,calc(100vh-499px))] lg:has-[[data-thread]]:[--box-max:max(58px,calc(100vh-547px))] lg:pointer-events-none lg:[&>*]:pointer-events-auto"
            }`}
            data-lenis-prevent
          >
            {/* The agent answers right above the bar: one place to ask, and to watch it work. */}
            <AgentChat
              projectId={project.id}
              userId={userId}
              versionId={selectedVersion}
              job={job}
              onJobStarted={setJob}
              quality={quality}
              prefs={prefs}
              onChanged={() => {
                setDetail(null);
                setDetailTick((t) => t + 1);
                void loadVersions();
                // A new file the agent made (a narration) shows in Files at once.
                void loadProject();
              }}
              onToolRunning={watchForToolVersion}
              syncAfterRemake={syncHandOff}
              onLipsPending={holdLips}
            />
            <AgentPrompt
              // Compact as soon as the agent is working: the home sections must never sit over the progress card (Charles 2026-11-11).
              hasResult={!emptyStage}
              references={references}
              initialText={versions.length === 0 && !autoStart ? project.initial_instruction ?? "" : ""}
              quality={quality}
              onQuality={setQuality}
              prefs={prefs}
              onPrefs={setPrefs}
              projectId={project.id}
              onReferencesChanged={() => loadProject().then(() => undefined)}
            />
          </div>
          {/* Every version as a strip under the stage, each with its consistency score. */}
          <VersionList
            projectId={project.id}
            versions={shownVersions}
            selectedId={selectedVersion}
            onSelect={setSelectedVersion}
            onDeleted={async (id) => {
              const left = await loadVersions();
              // The shown version was deleted: show the newest one left (or the empty stage).
              if (id === selectedVersion) {
                const all = (function flat(n: VersionNode[]): VersionNode[] { return n.flatMap((v) => [v, ...flat(v.children)]); })(left);
                const next = all.sort((a, b) => b.number - a.number)[0]?.id ?? null;
                setSelectedVersion(next);
                // The last one went: its video leaves the canvas too, so the start screen isn't laid over it
                // (Charles 2026-11-19: "The video stays but the create page lays over it").
                if (!next) setDetail(null);
              }
            }}
          />
        </section>

      </div>
      </div>
    </main>
  );
}

/** The floating bar sits this far above the stage's bottom edge (lg:bottom-4), plus a hairline. */
const DOCK_GAP = 20;
/** Room for the bar before it is measured (the compact bar). */
const DOCK_ROOM_DEFAULT = 160;

/** Every version in the branch tree as a flat list, newest first (compare targets). */
function flattenVersions(nodes: VersionNode[]): Array<{ id: string; number: number; label: string | null; preview_url: string | null; media_type?: string }> {
  const out: Array<{ id: string; number: number; label: string | null; preview_url: string | null; media_type?: string }> = [];
  const walk = (list: VersionNode[]) => list.forEach((n) => {
    out.push({ id: n.id, number: n.number, label: n.label, preview_url: n.preview_url, media_type: n.media_type });
    walk(n.children);
  });
  walk(nodes);
  return out.sort((a, b) => b.number - a.number);
}

/** The most recently created version id in the tree. */
function lastVersion(nodes: VersionNode[]): string | null {
  let best: VersionNode | null = null;
  const walk = (list: VersionNode[]) =>
    list.forEach((n) => {
      if (!best || n.number > best.number) best = n;
      walk(n.children);
    });
  walk(nodes);
  return best ? (best as VersionNode).id : null;
}
