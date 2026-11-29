"use client";
import { Suspense, useState, useEffect, useRef, useCallback } from "react";
import {
  ArrowRight,
  UploadSimple,
  Sparkle,
  CheckCircle,
  Clock,
  XCircle,
  CircleNotch,
  X,
  Image as ImageIcon,
  VideoCamera,
  Lightning,
  ChatCircle,
  ClockCounterClockwise,
} from "phosphor-react";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import { workspaceHeaders } from "@/lib/enterprise/workspaceClient";
import { notifyCreditsChanged } from "@/lib/creditEvents";
import { useDecisionLayerTour } from "../hooks/useDecisionLayerTour";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import InsufficientCreditsBadge from "@/app/components/InsufficientCreditsBadge";
import CreditGate from "@/app/components/CreditGate";
import { useCreditBalance, useActionCost } from "@/app/hooks/useCreditStatus";
import { validateImageFile } from "@/lib/imageValidation";
import { fileMime } from "@/lib/remix/projectRules";
import type { Evaluation } from "@/lib/decisionLayerEvaluation";
import QuickStart, { type QuickStartInput } from "./QuickStart";
import DecisionResults, { DecisionFailed, DecisionProgress } from "./DecisionResults";
import { briefMessage, mediaTypeFor } from "@/lib/decisionLayerIntakeRules";
import { forgetKeptFiles, keepFiles, loadKeptFiles } from "./keptFiles";
import { failedAnswer } from "@/lib/heartbeatResponse";
import { VIDEO_ANALYSIS_LIMIT_MS } from "@/lib/decisionLayerTiming";

/** The clock, for timing a run's tries (read in the analyze handler, never during render). */
const clockNow = () => Date.now();
const DECISION_LAYER_WELCOME_TRIGGER_KEY = "kz_decision_layer_welcome_trigger";
const DECISION_LAYER_INPUT_DEBUG =
  process.env.NEXT_PUBLIC_DECISION_LAYER_INPUT_DEBUG === "true";
// ─── Skeleton Loaders ────────────────────────────────────────────────────
const AgentMessageSkeleton = () => (
  <div className="bg-zinc-900/50 p-3 space-y-2 animate-pulse">
    <Lightning size={14} weight="fill" className="text-red-500 mb-1" />
    <div className="h-2 bg-zinc-800 rounded w-3/4"></div>
    <div className="h-2 bg-zinc-800 rounded w-full"></div>
    <div className="h-2 bg-zinc-800 rounded w-2/3"></div>
  </div>
);
const ResultsSkeleton = () => (
  <div className="space-y-3 animate-pulse">
    <div className="border-l-4 border-zinc-800 p-5 bg-zinc-900/10">
      <div className="h-4 bg-zinc-800 rounded w-1/2 mb-3"></div>
      <div className="h-2 bg-zinc-800 rounded w-full mb-2"></div>
      <div className="h-2 bg-zinc-800 rounded w-3/4"></div>
    </div>
    <div className="grid grid-cols-3 gap-px bg-zinc-800">
      {[1, 2, 3].map((i) => (
        <div key={i} className="bg-black p-3">
          <div className="h-2 bg-zinc-800 rounded w-1/2 mb-2"></div>
          <div className="h-3 bg-zinc-800 rounded w-3/4"></div>
        </div>
      ))}
    </div>
  </div>
);
const RemixStudioActionSkeleton = () => (
  <div className="mt-4 border border-white/[0.08] bg-[#121214] p-3 animate-pulse rounded-2xl">
    <div className="flex items-center gap-2 mb-3">
      <CircleNotch size={14} className="text-red-400 animate-spin" />
      <p className="text-red-300 text-xs uppercase tracking-wider">
        Preparing your remix plan
      </p>
    </div>
    <div className="h-2 bg-zinc-800 rounded w-4/5 mb-2" />
    <div className="h-2 bg-zinc-800 rounded w-3/5 mb-3" />
    <div className="h-8 bg-zinc-800 rounded w-44" />
  </div>
);
// ─── URL detection ───────────────────────────────────────────────────────
// Agent replies are plain text rendered with `whitespace-pre-wrap`, so anything
// the model emits as markdown used to show up as literal asterisks. Coaching
// mode now answers with anchored notes ("[0:12] Motion (critical) — ..."), so
// the renderer resolves inline emphasis and lifts the position marker out of
// the line where a creator can scan for it.
const URL_REGEX = /(https?:\/\/[^\s]+)/g;
const LINE_MARKER_REGEX = /^(\s*)(\[[^\]\n]{1,48}\])(.*)$/;

const renderInlineText = (text: string, keyPrefix: string) =>
  text.split(URL_REGEX).map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (part.match(URL_REGEX)) {
      return (
        <a
          key={key}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-500 hover:text-blue-400 underline break-all"
        >
          {part}
        </a>
      );
    }
    return (
      <span key={key}>
        {part.split(/(\*\*[^*\n]+\*\*)/g).map((segment, segIndex) =>
          segment.startsWith("**") && segment.endsWith("**") ? (
            <strong key={`${key}-b${segIndex}`} className="font-medium">
              {segment.slice(2, -2)}
            </strong>
          ) : (
            <span key={`${key}-t${segIndex}`}>{segment}</span>
          ),
        )}
      </span>
    );
  });

const formatMessageWithLinks = (text: string) =>
  text.split("\n").map((line, index) => {
    const marker = line.match(LINE_MARKER_REGEX);
    return (
      <span key={index}>
        {index > 0 ? "\n" : ""}
        {marker ? (
          <>
            {marker[1]}
            <span className="text-red-400 font-mono">{marker[2]}</span>
            {renderInlineText(marker[3], `l${index}`)}
          </>
        ) : (
          renderInlineText(line, `l${index}`)
        )}
      </span>
    );
  });

const mapRawContentTypeToFileMode = (
  rawType?: string | null,
): "image" | "video" | "audio" | "text" | null => {
  if (!rawType) return null;
  const value = rawType.toLowerCase();

  if (
    value.startsWith("image/") ||
    ["image", "images", "visual", "photo", "illustration", "3d"].includes(value)
  ) {
    return "image";
  }
  if (
    value.startsWith("video/") ||
    ["video", "videos", "motion"].includes(value)
  ) {
    return "video";
  }
  if (
    value.startsWith("audio/") ||
    ["audio", "music", "sound"].includes(value)
  ) {
    return "audio";
  }
  if (
    value.startsWith("text/") ||
    ["text", "code", "prompt", "document", "json", "markdown"].includes(value)
  ) {
    return "text";
  }

  return null;
};

const mapContentTypeToContextMedia = (
  rawType?: string | null,
): string | null => {
  const mode = mapRawContentTypeToFileMode(rawType);
  if (mode === "image") return "images";
  if (mode === "video") return "video";
  if (mode === "audio") return "audio";
  if (mode === "text") return "text";
  return null;
};

const mapContextMediaToFileMode = (
  mediaType?: string | null,
): "image" | "video" | "audio" | "text" | null => {
  if (!mediaType) return null;
  if (mediaType === "images") return "image";
  if (mediaType === "video") return "video";
  if (mediaType === "audio") return "audio";
  if (mediaType === "text") return "text";
  return null;
};
// ─── Types ───────────────────────────────────────────────────────────────
interface UploadedFile {
  file: File;
  preview: string | null;
  type: string;
  role: "primary" | "supporting";
}
/** The files' identity for the stale check: names, sizes and dates. */
function fileSetHash(files: Array<{ file: File }>): string {
  if (files.length === 0) return "";
  return files
    .map((f) => `${f.file.name}_${f.file.size}_${f.file.lastModified}`)
    .sort()
    .join("|");
}
interface AnalysisApiKey {
  label: string;
  masked: string;
}
interface AnalysisApiInfo {
  provider: string;
  models: string[];
  keys: AnalysisApiKey[];
  endpoint: string;
  statusLog?: string[];
}
type AnalysisMode = "fast" | "full";
const MB = 1024 * 1024;
const UPLOAD_LIMITS = {
  imageBytes: 25 * MB,
  audioBytes: 100 * MB,
  videoBytes: 200 * MB,
  pdfBytes: 25 * MB,
  textBytes: 10 * MB,
  maxVideoDurationSeconds: 120,
  maxPrimaryAssets: 1,
  maxSupportingAssets: 3,
  maxTotalAssets: 4,
} as const;
// ═══════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════════════
function DecisionLayerFlowContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const handoffMediaType = mapContentTypeToContextMedia(
    searchParams?.get("content_type"),
  );
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([]);
  const [incomingAsset, setIncomingAsset] = useState<{
    file: File;
    title: string;
    contentType: string;
    suggestedMode: "image" | "video" | "audio" | "text" | null;
  } | null>(null);
  const injectedIncomingRef = useRef<boolean>(false);
  // Synchronously-updated ref so race conditions with async state never miss it
  const incomingMediaTypeRef = useRef<string | null>(null);
  const [customPrompt, setCustomPrompt] = useState<string>("");
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  // The last analysis ended in an error (shown on its own card, with Try again).
  const [runFailed, setRunFailed] = useState<boolean>(false);
  const [toast, setToast] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [analysisElapsedMs, setAnalysisElapsedMs] = useState<number>(0);
  const [analysisApiInfo, setAnalysisApiInfo] =
    useState<AnalysisApiInfo | null>(null);
  const [otherTargetField, setOtherTargetField] = useState<string | null>(null);
  const [userType, setUserType] = useState<
    "hobbyist" | "professional" | "unsure"
  >("unsure");
  const [hasAskedPreQuestion, setHasAskedPreQuestion] =
    useState<boolean>(false);
  // Agent chat
  const [agentMessages, setAgentMessages] = useState<
    Array<{ role: "agent" | "user"; content: string }>
  >([]);
  const [userMessage, setUserMessage] = useState<string>("");
  const [isAgentTyping, setIsAgentTyping] = useState<boolean>(false);
  const [showButtons, setShowButtons] = useState<boolean>(false);
  const [buttons, setButtons] = useState<any[]>([]);
  const [isPreparingRemixStudio, setIsPreparingRemixStudio] =
    useState<boolean>(false);
  const [userIntent, setUserIntent] = useState<string>("");
  const [conversationPhase, setConversationPhase] = useState<
    | "greeting"
    | "pain-diagnosis"
    | "intent-summary"
    | "awaiting-upload"
    | "extracting-media"
    | "decision-evaluation"
    | "decision-options"
    | "companion"
  >("greeting");
  const [showUploadArea, setShowUploadArea] = useState<boolean>(false);
  const [fileMode, setFileMode] = useState<
    "image" | "video" | "audio" | "text" | null
  >(null);
  const [analysisMode, setAnalysisMode] = useState<AnalysisMode>("fast");
  // One screen first (Charles 2026-11-18: "identifying blockers and uploads all on one screen. Or even
  // talk to the agent"): QuickStart.tsx. The step-by-step chat is one click away and runs as before.
  const [quickStartOpen, setQuickStartOpen] = useState<boolean>(true);
  // Files handed over by the start screen, analysed once the state they need is in place (the tick
  // re-runs the effect; the ref holds the files).
  const pendingQuickRunRef = useRef<UploadedFile[] | null>(null);
  const [quickRunTick, setQuickRunTick] = useState<number>(0);
  const analysisStartedAtRef = useRef<number | null>(null);
  const analysisTimerRef = useRef<number | null>(null);
  const toastTimeoutRef = useRef<number | null>(null);

  // Credits: disable actions when the user can't afford the current analysis.
  const creditBalance = useCreditBalance();
  const actionCost = useActionCost(
    fileMode ? `decision_layer_${fileMode}` : null,
  );
  const creditsInsufficient =
    creditBalance !== null &&
    actionCost !== null &&
    actionCost > 0 &&
    creditBalance < actionCost;

  const clearAnalysisTimer = () => {
    if (analysisTimerRef.current !== null) {
      window.clearInterval(analysisTimerRef.current);
      analysisTimerRef.current = null;
    }
  };

  const startAnalysisTimer = () => {
    clearAnalysisTimer();
    analysisStartedAtRef.current = Date.now();
    setAnalysisElapsedMs(0);
    analysisTimerRef.current = window.setInterval(() => {
      if (analysisStartedAtRef.current !== null) {
        setAnalysisElapsedMs(Date.now() - analysisStartedAtRef.current);
      }
    }, 100);
  };

  const stopAnalysisTimer = () => {
    if (analysisStartedAtRef.current !== null) {
      setAnalysisElapsedMs(Date.now() - analysisStartedAtRef.current);
    }
    clearAnalysisTimer();
    analysisStartedAtRef.current = null;
  };

  const showToast = (type: "success" | "error", message: string) => {
    setToast({ type, message });
    if (toastTimeoutRef.current !== null) {
      window.clearTimeout(toastTimeoutRef.current);
    }
    toastTimeoutRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimeoutRef.current = null;
    }, 5000);
  };

  const formatAnalysisDuration = (ms: number) => {
    const totalSeconds = Math.max(0, Math.round(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
  };

  const buildErrorMessage = (data: any, fallback: string) => {
    const base =
      typeof data?.error === "string" && data.error.trim()
        ? data.error.trim()
        : fallback;
    const details =
      typeof data?.details === "string" && data.details.trim()
        ? data.details.trim()
        : "";

    if (!details || base.includes(details)) return base;
    return `${base}: ${details}`;
  };
  const extractAnalysisApiInfo = (data: any, endpoint: string) => ({
    provider: data.debug?.api?.provider || "Decision Layer API",
    models: Array.isArray(data.debug?.api?.models)
      ? data.debug.api.models
      : Array.isArray(data.debug?.models_used)
        ? data.debug.models_used
        : typeof data.debug?.model_used === "string"
          ? [data.debug.model_used]
          : [],
    keys: Array.isArray(data.debug?.api?.keys) ? data.debug.api.keys : [],
    endpoint,
    statusLog: Array.isArray(data.debug?.api?.statusLog)
      ? data.debug.api.statusLog
      : Array.isArray(data.evaluation?.analysisStatusLog)
        ? data.evaluation.analysisStatusLog
        : [],
  });
  const [analysisStatusLog, setAnalysisStatusLog] = useState<string[]>([]);
  const analysisStatusTimersRef = useRef<number[]>([]);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const initializationLock = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [creatorContext, setCreatorContext] = useState<{
    goal?: string;
    buyer?: string;
    mediaType?: string;
    timeConstraint?: string;
    qualityLevel?: string;
    blocker?: string;
  }>({});
  const [stepProgress, setStepProgress] = useState<number>(0);
  const [showOtherInline, setShowOtherInline] = useState<boolean>(false);
  const [contextStep, setContextStep] = useState<number>(0);
  const [startOverProgress, setStartOverProgress] = useState(0);
  const [startOverActive, setStartOverActive] = useState(false);
  const startOverIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const [showInlineInput, setShowInlineInput] = useState<boolean>(false);
  const [inlineInputValue, setInlineInputValue] = useState<string>("");
  const inlineInputRef = useRef<HTMLInputElement>(null);
  const audioUnlocked = useRef(false);
  const currentTTSAbortRef = useRef<AbortController | null>(null);
  const isSpeakingRef = useRef(false);
  const hasSpokenInitialGreetingRef = useRef(false);
  const shouldPlayWelcomeFromClickRef = useRef(false);
  const shouldLaunchTourFromTriggerRef = useRef(false);
  const [fileHash, setFileHash] = useState<string>("");
  const [evaluationFileHash, setEvaluationFileHash] = useState<string>("");
  const [clientSignals, setClientSignals] = useState<any[]>([]);
  const [localDescription, setLocalDescription] = useState<string>("");
  const [evaluationMessageIndex, setEvaluationMessageIndex] =
    useState<number>(-1);
  const GREETING_MESSAGE = "__GREETING__";
  const RETURN_MESSAGE = "__RETURN_GREETING__";
  const [leftWidth, setLeftWidth] = useState(55); // percentage
  const isDragging = useRef(false);

  const logDecisionLayerInput = useCallback(
    (event: string, payload?: Record<string, unknown>) => {
      if (!DECISION_LAYER_INPUT_DEBUG) return;
      if (payload) {
        console.info(`[decision-layer][input] ${event}`, payload);
        return;
      }
      console.info(`[decision-layer][input] ${event}`);
    },
    [],
  );

  const scrollDecisionLayerToBottom = useCallback(
    (reason: string, behavior: ScrollBehavior = "smooth") => {
      const anchor = messagesEndRef.current;
      const container = anchor?.parentElement;
      if (!anchor || !container) return;

      logDecisionLayerInput("auto-scroll", {
        reason,
        behavior,
        scrollTop: container.scrollTop,
        scrollHeight: container.scrollHeight,
        clientHeight: container.clientHeight,
      });

      requestAnimationFrame(() => {
        anchor.scrollIntoView({ behavior, block: "end" });
      });
    },
    [logDecisionLayerInput],
  );

  const clearAnalysisStatusTimers = () => {
    analysisStatusTimersRef.current.forEach((timerId) =>
      window.clearTimeout(timerId),
    );
    analysisStatusTimersRef.current = [];
  };

  const scheduleAnalysisStatusLog = (
    mode: "image" | "video" | "audio" | "text" | null,
  ) => {
    clearAnalysisStatusTimers();

    const initialLog =
      mode === "image"
        ? [
            "Starting Decision Layer Analysis (Phase 2)...",
            "Images: 1, Videos: 0",
            "Analyzing 1 image(s) with 3-call pipeline...",
            "Analyzing image 1/1...",
            "Starting Gemini Vision Analysis (6-Axis + Coaching + Pricing)...",
            "Gemini Call 1: Visual Description...",
            "[gemini] generateContent attempt using the Pro model",
          ]
        : mode === "video"
          ? [
              "Starting Decision Layer Analysis (Phase 2)...",
              "Extracting frames from the uploaded video.",
            ]
          : mode === "audio"
            ? [
                "Starting Decision Layer Analysis (Phase 2)...",
                "Preparing audio understanding pipeline.",
              ]
            : mode === "text"
              ? [
                  "Starting Decision Layer Analysis (Phase 2)...",
                  "Preparing text analysis pipeline.",
                ]
              : ["Starting Decision Layer Analysis (Phase 2)..."];

    setAnalysisStatusLog(initialLog);

    const scheduledEntries =
      mode === "image"
        ? [
            {
              delay: 2500,
              message:
                "[gemini] generateContent retrying after transient error on the Pro model...",
            },
            {
              delay: 6000,
              message:
                "[gemini] generateContent continuing on the Pro model only.",
            },
            {
              delay: 9000,
              message: "Waiting for visual verification result before scoring and coaching calls.",
            },
          ]
        : mode === "video"
          ? [
              {
                delay: 2500,
                message: "Analyzing extracted frames with Gemini.",
              },
              {
                delay: 6000,
                message: "Scoring technical, creative, and market readiness.",
              },
            ]
          : mode === "audio"
            ? [
                {
                  delay: 2500,
                  message: "Listening for structure, quality, and audience fit.",
                },
                {
                  delay: 6000,
                  message: "Scoring readiness and building recommendations.",
                },
              ]
            : [
                {
                  delay: 2500,
                  message: "Reading the content and extracting key signals.",
                },
                {
                  delay: 6000,
                  message: "Scoring readiness and building recommendations.",
                },
              ];

    analysisStatusTimersRef.current = scheduledEntries.map(({ delay, message }) =>
      window.setTimeout(() => {
        setAnalysisStatusLog((prev) =>
          prev.includes(message) ? prev : [...prev, message],
        );
      }, delay),
    );
  };
  const placeholderTexts = [
    "Talk to me instead...",
    "Ask me anything about your content...",
    "What's holding you back?",
    "Not sure where to start?",
    "What do you want to know?",
  ];
  const [animatedPlaceholder, setAnimatedPlaceholder] = useState("");
  const [phIndex, setPhIndex] = useState(0);
  const [phDeleting, setPhDeleting] = useState(false);
  const [showTour, setShowTour] = useState(false);
  const [tourEnabled, setTourEnabled] = useState<boolean>(true);
  useEffect(() => {
    return () => {
      clearAnalysisTimer();
      if (toastTimeoutRef.current !== null) {
        window.clearTimeout(toastTimeoutRef.current);
      }
    };
  }, []);
  useEffect(() => {
    setTourEnabled(
      localStorage.getItem("kz_decision_layer_tour_disabled") !== "1",
    );
  }, []);
  const handleTourEnd = useCallback(() => setShowTour(false), []);
  const logHandoffToTerminal = useCallback(
    async (stage: string, payload: Record<string, unknown> = {}) => {
      try {
        await fetch("/api/decision-layer/handoff-debug", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stage, payload }),
        });
      } catch {}
    },
    [],
  );

  useDecisionLayerTour(showTour, handleTourEnd);

  // Lock page scroll and hide footer for this page
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const footer = document.querySelector("footer") as HTMLElement | null;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    if (footer) footer.style.display = "none";
    return () => {
      html.style.overflow = "";
      body.style.overflow = "";
      if (footer) footer.style.display = "";
    };
  }, []);

  // ─── Pull asset from ?asset_id query param (deep-analysis handoff) ───
  useEffect(() => {
    const assetId = searchParams?.get("asset_id");
    const contentTypeParam = searchParams?.get("content_type");
    const storagePathParam = searchParams?.get("storage_path");
    const assetTitleParam = searchParams?.get("asset_title");
    const mimeTypeParam = searchParams?.get("mime_type");
    void logHandoffToTerminal("decision_layer_handoff_seen", {
      assetId: assetId || null,
      contentTypeParam: contentTypeParam || null,
      storagePathParam: storagePathParam || null,
      assetTitleParam: assetTitleParam || null,
      mimeTypeParam: mimeTypeParam || null,
      handoffMediaType: handoffMediaType || null,
      query: searchParams?.toString() || "",
    });

    if (handoffMediaType) {
      incomingMediaTypeRef.current = handoffMediaType;
      setCreatorContext((prev) =>
        prev.mediaType ? prev : { ...prev, mediaType: handoffMediaType },
      );
      const inferredMode = mapContextMediaToFileMode(handoffMediaType);
      if (inferredMode) {
        setFileMode((prev) => prev ?? inferredMode);
      }
    }

    if (!assetId) {
      void logHandoffToTerminal("decision_layer_handoff_missing_asset_id", {
        query: searchParams?.toString() || "",
      });
      return;
    }
    let cancelled = false;

    (async () => {
      try {
        const { data: asset, error: assetLookupError } = await supabase
          .from("assets")
          .select("id, title, content_type, storage_path, mime_type")
          .eq("id", assetId)
          .maybeSingle();

        void logHandoffToTerminal("decision_layer_asset_lookup", {
          assetId,
          assetFound: !!asset,
          assetLookupError: assetLookupError?.message || null,
          storagePath: asset?.storage_path || null,
          assetContentType: asset?.content_type || null,
          mimeType: asset?.mime_type || null,
        });

        const resolvedAsset =
          asset && asset.storage_path
            ? asset
            : storagePathParam
              ? {
                  id: assetId,
                  title: assetTitleParam || "asset",
                  content_type: contentTypeParam || mimeTypeParam || "",
                  storage_path: storagePathParam,
                  mime_type: mimeTypeParam || null,
                }
              : null;

        if (!asset?.storage_path && resolvedAsset?.storage_path) {
          void logHandoffToTerminal("decision_layer_asset_lookup_fallback", {
            assetId,
            storagePath: resolvedAsset.storage_path,
            contentType: resolvedAsset.content_type || null,
            mimeType: resolvedAsset.mime_type || null,
          });
        }

        if (!resolvedAsset || !resolvedAsset.storage_path || cancelled) {
          void logHandoffToTerminal("decision_layer_asset_lookup_abort", {
            assetId,
            cancelled,
            hasAsset: !!asset,
            hasStoragePath: !!asset?.storage_path,
            hasFallbackStoragePath: !!storagePathParam,
          });
          return;
        }

        let blob: Blob | null = null;

        // First try authenticated storage access (works for private/unlisted assets).
        const { data: privateBlob, error: privateBlobError } =
          await supabase.storage
            .from("assets")
            .download(resolvedAsset.storage_path);

        void logHandoffToTerminal("decision_layer_private_download", {
          assetId,
          ok: !privateBlobError && !!privateBlob,
          error: privateBlobError?.message || null,
          size: privateBlob?.size ?? null,
          type: privateBlob?.type ?? null,
        });

        if (!privateBlobError && privateBlob) {
          blob = privateBlob;
        }

        // Fallback for public buckets/legacy paths.
        if (!blob) {
          const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/assets/${resolvedAsset.storage_path}`;
          const res = await fetch(url);
          void logHandoffToTerminal("decision_layer_public_download", {
            assetId,
            ok: res.ok,
            status: res.status,
          });
          if (res.ok) {
            blob = await res.blob();
            void logHandoffToTerminal("decision_layer_public_download_blob", {
              assetId,
              size: blob.size,
              type: blob.type || null,
            });
          }
        }

        if (!blob) {
          setError(
            "Could not auto-load this incoming asset. Please upload it manually.",
          );
          void logHandoffToTerminal("decision_layer_blob_missing", {
            assetId,
          });
          return;
        }
        if (cancelled) {
          void logHandoffToTerminal("decision_layer_handoff_cancelled", {
            assetId,
          });
          return;
        }

        const filename =
          resolvedAsset.storage_path.split("/").pop() ||
          resolvedAsset.title ||
          "asset";
        const file = new File([blob], filename, {
          type:
            blob.type || resolvedAsset.mime_type || "application/octet-stream",
        });

        const ct = (
          resolvedAsset.content_type ||
          resolvedAsset.mime_type ||
          ""
        ).toLowerCase();
        const suggestedMode = mapRawContentTypeToFileMode(ct);

        // mediaType value the creator-context flow expects
        const mediaTypeValue =
          suggestedMode === "image"
            ? "images"
            : suggestedMode === "video"
              ? "video"
              : suggestedMode === "audio"
                ? "audio"
                : suggestedMode === "text"
                  ? "text"
                  : null;

        setIncomingAsset({
          file,
          title: resolvedAsset.title || filename,
          contentType: ct,
          suggestedMode,
        });
        setError("");
        void logHandoffToTerminal("decision_layer_incoming_asset_ready", {
          assetId,
          fileName: filename,
          fileType: file.type,
          fileSize: file.size,
          suggestedMode: suggestedMode || null,
          mediaTypeValue: mediaTypeValue || null,
        });

        // Skip the media-type question + content-type picker since we know it
        if (suggestedMode) setFileMode(suggestedMode);
        if (mediaTypeValue) {
          incomingMediaTypeRef.current = mediaTypeValue;
          setCreatorContext((prev) =>
            prev.mediaType ? prev : { ...prev, mediaType: mediaTypeValue },
          );
        }
      } catch (err) {
        console.error("Failed to load incoming asset:", err);
        void logHandoffToTerminal("decision_layer_handoff_error", {
          assetId,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [searchParams, handoffMediaType, logHandoffToTerminal]);

  // ─── Auto-inject incoming asset file once user picks matching fileMode ──
  useEffect(() => {
    if (!incomingAsset || !fileMode) return;
    if (injectedIncomingRef.current) return;
    if (uploadedFiles.length > 0 || evaluation) return;
    if (
      incomingAsset.suggestedMode &&
      incomingAsset.suggestedMode !== fileMode
    ) {
      void logHandoffToTerminal("decision_layer_auto_inject_mode_mismatch", {
        fileMode,
        suggestedMode: incomingAsset.suggestedMode,
      });
      return; // User picked a different mode than the asset supports; stay quiet
    }

    injectedIncomingRef.current = true;
    void logHandoffToTerminal("decision_layer_auto_inject_triggered", {
      fileMode,
      suggestedMode: incomingAsset.suggestedMode || null,
      fileName: incomingAsset.file.name,
      fileType: incomingAsset.file.type,
      fileSize: incomingAsset.file.size,
    });
    const dt = new DataTransfer();
    dt.items.add(incomingAsset.file);
    void handleFileUpload({ target: { files: dt.files } } as any, {
      autoAnalyze: false,
      source: "incoming_handoff",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    incomingAsset,
    fileMode,
    uploadedFiles.length,
    evaluation,
    logHandoffToTerminal,
  ]);

  // Stop TTS immediately when user leaves the page
  useEffect(() => {
    return () => {
      currentTTSAbortRef.current?.abort();
      currentTTSAbortRef.current = null;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // ─── Restore persisted session on mount ──────────────────────────────
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem("kz_dl_session");
      if (!saved) return;
      const s = JSON.parse(saved);
      if (s.agentMessages?.length > 0) {
        initializationLock.current = true;
        setAgentMessages(s.agentMessages);
        setConversationPhase(s.conversationPhase || "greeting");
        setShowButtons(s.showButtons ?? false);
        setButtons(s.buttons ?? []);
        setCreatorContext(s.creatorContext ?? {});
        setFileMode(s.fileMode ?? null);
        setUserType(s.userType ?? "unsure");
        setUserIntent(s.userIntent ?? "");
        setEvaluationMessageIndex(s.evaluationMessageIndex ?? -1);
        setShowUploadArea(s.showUploadArea ?? false);
        setStepProgress(s.stepProgress ?? 0);
        setFileHash(s.fileHash ?? "");
        setEvaluationFileHash(s.evaluationFileHash ?? "");
        if (s.evaluation) {
          setEvaluation(s.evaluation);
          // The file it was made on, kept in this browser (keptFiles.ts): back with the decision, so it
          // shows and can go to the Remix Studio (Charles 2026-11-21: "When you leave the decision layer
          // and go back the image is no longer there"). Only the same files: never another decision's.
          const wanted: string = s.evaluationFileHash || s.fileHash || "";
          void loadKeptFiles().then((kept) => {
            if (!kept) return;
            const restored: UploadedFile[] = kept.map((k) => ({
              file: k.file,
              type: k.type,
              role: k.role,
              preview: k.type === "pdf" || k.type === "text" ? null : URL.createObjectURL(k.file),
            }));
            if (!wanted || fileSetHash(restored) !== wanted) {
              restored.forEach((r) => r.preview && URL.revokeObjectURL(r.preview));
              return;
            }
            setUploadedFiles((current) => (current.length ? current : restored));
          });
        }
      }
    } catch {}
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The files of the decision on screen are kept in this browser, to come back to (keptFiles.ts).
  useEffect(() => {
    if (uploadedFiles.length) void keepFiles(uploadedFiles.map((f) => ({ file: f.file, role: f.role, type: f.type })));
  }, [uploadedFiles]);

  // ─── Persist session on every key state change ───────────────────────
  useEffect(() => {
    if (agentMessages.length === 0) return;
    try {
      sessionStorage.setItem(
        "kz_dl_session",
        JSON.stringify({
          agentMessages,
          evaluation,
          conversationPhase,
          showButtons,
          buttons,
          creatorContext,
          fileMode,
          userType,
          userIntent,
          evaluationMessageIndex,
          showUploadArea,
          stepProgress,
          fileHash,
          evaluationFileHash,
        }),
      );
    } catch {}
  }, [
    agentMessages,
    evaluation,
    conversationPhase,
    showButtons,
    buttons,
    creatorContext,
    fileMode,
    userType,
    userIntent,
    evaluationMessageIndex,
    showUploadArea,
    stepProgress,
    fileHash,
    evaluationFileHash,
  ]);

  // ─── Initialize agent greeting (no GPT call) ───────────────────────
  useEffect(() => {
    if (initializationLock.current || agentMessages.length > 0) return;
    initializationLock.current = true;
    const greetings = ["__GREETING_3__"];
    setAgentMessages([
      {
        role: "agent",
        content: greetings[Math.floor(Math.random() * greetings.length)],
      },
    ]);
    setShowButtons(true);
    setButtons([
      { id: "quality", label: "Quality", description: "is it good enough?" },
      {
        id: "pricing",
        label: "Pricing",
        description: "I don't know what to charge",
      },
      {
        id: "platform",
        label: "Where to sell",
        description: "no idea where this fits",
      },
      { id: "time", label: "Time to package", description: "it takes forever" },
      {
        id: "consistency",
        label: "Consistency",
        description: "things keep drifting",
      },
      { id: "general", label: "Everything feels stuck", description: "" },
      { id: "other_option", label: "→ Custom", description: "" },
    ]);
  }, []);

  useEffect(() => {
    if (messagesEndRef.current && agentMessages.length > 1) {
      const lastMessage = agentMessages[agentMessages.length - 1];
      const shouldForceScroll = lastMessage?.role === "user" || isAgentTyping;
      if (evaluation && !shouldForceScroll) return;
      scrollDecisionLayerToBottom("messages-updated", "auto");
    }
  }, [agentMessages, evaluation, isAgentTyping, scrollDecisionLayerToBottom]);

  useEffect(() => {
    if (isAgentTyping && !isAnalyzing) {
      scrollDecisionLayerToBottom("agent-typing", "smooth");
    }
  }, [isAgentTyping, isAnalyzing, scrollDecisionLayerToBottom]);
  //
  useEffect(() => {
    const current = placeholderTexts[phIndex];
    let timeout: ReturnType<typeof setTimeout>;

    if (!phDeleting && animatedPlaceholder.length < current.length) {
      timeout = setTimeout(
        () =>
          setAnimatedPlaceholder(
            current.slice(0, animatedPlaceholder.length + 1),
          ),
        65,
      );
    } else if (!phDeleting && animatedPlaceholder.length === current.length) {
      timeout = setTimeout(() => setPhDeleting(true), 2200);
    } else if (phDeleting && animatedPlaceholder.length > 0) {
      timeout = setTimeout(
        () => setAnimatedPlaceholder((prev) => prev.slice(0, -1)),
        35,
      );
    } else if (phDeleting && animatedPlaceholder.length === 0) {
      setPhDeleting(false);
      setPhIndex((i) => (i + 1) % placeholderTexts.length);
    }

    return () => clearTimeout(timeout);
  }, [animatedPlaceholder, phDeleting, phIndex]);
  //
  // ─── Upload acknowledgement ───────────────────────────────────────────
  useEffect(() => {
    if (
      uploadedFiles.length > 0 &&
      conversationPhase === "greeting" &&
      !hasAskedPreQuestion
    ) {
      setConversationPhase("pain-diagnosis");
      setHasAskedPreQuestion(true);
      const acknowledgeUpload = async () => {
        setIsAgentTyping(true);
        try {
          const response = await fetch("/api/decision-layer/agent-chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              messages: agentMessages,
              phase: "pain-diagnosis",
              hasUploadedFiles: true,
              hasEvaluation: false,
              userIntent,
              fileCount: uploadedFiles.length,
              userType,
            }),
          });
          const data = await response.json();
          if (data.success) {
            setAgentMessages((prev) => [
              ...prev,
              { role: "agent", content: data.message },
            ]);
            if (data.showButtons) {
              setShowButtons(true);
              setButtons(data.buttons || []);
            }
          }
        } catch (error) {
          console.error("Agent error:", error);
        } finally {
          setIsAgentTyping(false);
        }
      };
      acknowledgeUpload();
    }
  }, [uploadedFiles.length, conversationPhase, hasAskedPreQuestion]);
  useEffect(() => {
    if (
      isAnalyzing &&
      (conversationPhase === "awaiting-upload" ||
        conversationPhase === "extracting-media")
    ) {
      setConversationPhase("decision-evaluation");
      const notifyAnalysis = async () => {
        setIsAgentTyping(true);
        try {
          const response = await fetch("/api/decision-layer/agent-chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              messages: agentMessages,
              phase: "decision-evaluation",
              hasUploadedFiles: true,
              hasEvaluation: false,
              userIntent,
            }),
          });
          const data = await response.json();
          if (data.success) {
            setAgentMessages((prev) => [
              ...prev,
              { role: "agent", content: data.message },
            ]);
          }
        } catch (error) {
          console.error("Agent error:", error);
        } finally {
          setIsAgentTyping(false);
        }
      };
      notifyAnalysis();
    }
  }, [isAnalyzing]);
  // ─── Stale state detection ────────────────────────────────────────
  useEffect(() => {
    if (
      evaluation &&
      evaluationFileHash &&
      fileHash &&
      fileHash !== evaluationFileHash
    ) {
      setEvaluation(null);
      setAgentMessages((prev) => [
        ...prev,
        {
          role: "agent",
          content:
            "Your files changed since the last evaluation. The previous results have been cleared. Hit Analyze when you're ready to re-evaluate.",
        },
      ]);
      setShowButtons(false);
      setButtons([]);
      // Auto-start evaluation after a brief delay for preview to render
      setTimeout(() => {
        runEvaluation();
      }, 500);
    }
  }, [fileHash]);
  useEffect(() => {
    if (evaluation && conversationPhase === "decision-evaluation") {
      setConversationPhase("decision-options");
      const presentResults = async () => {
        setIsAgentTyping(true);
        try {
          const response = await fetch("/api/decision-layer/agent-chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              messages: agentMessages,
              phase: "decision-options",
              hasUploadedFiles: true,
              hasEvaluation: true,
              userIntent,
              evaluation,
              creatorContext,
            }),
          });
          const data = await response.json();
          if (data.success) {
            setAgentMessages((prev) => {
              const newMsg = { role: "agent" as const, content: data.message };
              const updated = [...prev, newMsg];
              setEvaluationMessageIndex(updated.length - 1);
              return updated;
            });
            speakText(data.message);
            // Scroll to top of results instead of bottom
            setTimeout(() => {
              const container = messagesEndRef.current?.parentElement;
              if (container) {
                const resultsEl = container.querySelector(
                  '[class*="border-l-4 p-5"]',
                );
                if (resultsEl) {
                  resultsEl.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  });
                }
              }
            }, 200);
            setConversationPhase("companion");
            setStepProgress(20);
            setShowButtons(true);
            setButtons([
              {
                id: "proceed_to_publish",
                label: "Publish Asset",
                description: "Publish to KAIZORA",
              },

              {
                id: "create_remix_plan",
                label: "Create Remix Plan",
                description: "AI remix strategy",
              },
              {
                id: "analyze_again",
                label: "Analyze Again",
                description: "Re-run evaluation",
              },
              {
                id: "improve_help",
                label: "Help Me Fix",
                description: "Coaching mode",
              },
            ]);
          }
        } catch (error) {
          console.error("Agent error:", error);
        } finally {
          setIsAgentTyping(false);
        }
      };
      presentResults();
    }
  }, [evaluation]);
  // ─── Button handler ───────────────────────────────────────────────────
  const handleButtonClick = async (buttonId: string) => {
    if (isAgentTyping) return;
    unlockAudio();
    currentTTSAbortRef.current?.abort();
    currentTTSAbortRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    isSpeakingRef.current = false;
    // Track progress for status bar
    setStepProgress((prev) => Math.min(prev + 1, 20));
    const choiceMessage =
      buttons.find((b) => b.id === buttonId)?.label || buttonId;
    if (buttonId === "upload_now") {
      if (uploadedFiles.length > 0) {
        setShowButtons(true);
        setButtons([
          {
            id: "analyze",
            label: "Analyze",
            description: "Run evaluation now",
          },
        ]);
        setAgentMessages((prev) => [
          ...prev,
          {
            role: "agent",
            content:
              "Your content is already loaded. Click Analyze when you're ready.",
          },
        ]);
        speakText(
          "Your content is already loaded. Click Analyze when you're ready.",
        );
        return;
      }
      setShowButtons(false);
      setHasAskedPreQuestion(true);
      setConversationPhase("awaiting-upload");
      setShowUploadArea(true);
      return;
    }
    if (buttonId === "analyze") {
      setShowButtons(false);
      setButtons([]);
      runEvaluation();
      return;
    }

    if (buttonId === "proceed_to_publish") {
      proceedToPublish();
      return;
    }
    if (buttonId === "save_to_vault") {
      // Save to vault - same as proceed but different route
      if (evaluation) {
        const filesData = await Promise.all(
          uploadedFiles.map(async (f) => {
            const base64 = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(reader.result as string);
              reader.readAsDataURL(f.file);
            });
            return {
              name: f.file.name,
              type: f.type,
              size: f.file.size,
              base64,
            };
          }),
        );
        sessionStorage.setItem(
          "decisionLayerData",
          JSON.stringify({ evaluation, uploadedFiles: filesData }),
        );
        router.push("/vault");
      }
      return;
    }
    if (buttonId === "analyze_again") {
      setEvaluation(null);
      setConversationPhase("awaiting-upload");
      setShowButtons(false);
      setButtons([]);
      runEvaluation();
      return;
    }
    if (buttonId === "improve_help") {
      // Trigger companion mode with "improve" intent
      setShowButtons(false);
      setButtons([]);
      const msg = {
        role: "user" as const,
        content: "Help me improve this content",
      };
      setAgentMessages((prev) => [...prev, msg]);
      setIsAgentTyping(true);
      try {
        const response = await fetch("/api/decision-layer/agent-chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: [...agentMessages, msg],
            phase: "companion",
            hasUploadedFiles: true,
            hasEvaluation: true,
            userIntent,
            evaluation,
            buttonClicked: "improve",
            creatorContext,
          }),
        });
        const data = await response.json();
        if (data.success) {
          setAgentMessages((prev) => [
            ...prev,
            { role: "agent", content: data.message },
          ]);
          // The notes are long and full of markers now — reading them aloud
          // verbatim is unusable, so speak the lead-in and let the text carry
          // the detail (same pattern as the remix plan).
          const noteCount = evaluation?.frameNotes?.length || 0;
          speakText(
            noteCount > 0
              ? `I've written up ${noteCount} issue${noteCount === 1 ? "" : "s"} with the exact spot each one shows up and how to fix it. They're below.`
              : "I've written up the full fix notes below.",
          );
          setShowButtons(true);
          setButtons([
            {
              id: "continue_after_improve",
              label: "Continue",
              description: "Back to options",
            },
          ]);
        }
      } catch (error) {
        console.error("Improve help error:", error);
      } finally {
        setIsAgentTyping(false);
      }
      return;
    }
    if (buttonId === "create_remix_plan") {
      // Without the file nothing can go to the studio: say so before a plan is written for nothing
      // (Charles 2026-11-21: "The button only creates the plan it doesn't send it to the remix studio").
      if (uploadedFiles.length === 0) {
        setAgentMessages((prev) => [
          ...prev,
          {
            role: "agent",
            content:
              "To send this to the Remix Studio I need the file itself, and it isn't on this page any more (files stay in your browser, not in Past decisions). Add the same file again where the video was, then press the button again.",
          },
        ]);
        return;
      }
      // One plan for the whole video, the lips included when they're off: the agent builds it and the studio
      // fixes everything in it (Charles 2026-11-22: "we have to fix the entire video"; "Do we still need the
      // fix lip sync button? … it's the agents job to catch these things and to build the best remix plan").
      setShowButtons(false);
      setButtons([]);
      setIsPreparingRemixStudio(true);
      const msg = {
        role: "user" as const,
        content: "Create a remix plan for my content",
      };
      setAgentMessages((prev) => [...prev, msg]);
      setIsAgentTyping(true);
      try {
        const data: { success?: boolean; message?: string; remakeBrief?: unknown } = await (
              await fetch("/api/decision-layer/agent-chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  messages: [...agentMessages, msg],
                  phase: "companion",
                  hasUploadedFiles: true,
                  hasEvaluation: true,
                  userIntent,
                  evaluation,
                  buttonClicked: "create_remix_plan",
                  creatorContext,
                }),
              })
            ).json();
        if (data.success && typeof data.message === "string") {
          const plan = data.message;
          setAgentMessages((prev) => [
            ...prev,
            { role: "agent", content: plan },
          ]);
          speakText("Your remix plan is ready. Opening the Remix Studio.");
          setIsAgentTyping(false);
          const promptMatch =
            plan.match(/Prompt:\s*"([^"]+)"/i) ||
            plan.match(/Prompt:\s*"(.+?)"/i) ||
            plan.match(/Prompt:\s*(.+?)(?:\n|$)/i);
          const firstPrompt = !promptMatch ? "" : promptMatch[1].trim();
          // Upload files to Supabase storage instead of base64
          const {
            data: { user },
          } = await supabase.auth.getUser();
          const userId = user?.id || "anonymous";
          const timestamp = Date.now();

          // A file that doesn't reach storage can't go to the Remix Studio: say so instead of
          // handing over without it (Charles 2026-11-17: "The flow from sending content from the
          // decision layer to the remix studio is broken").
          // The files go where the Remix Studio keeps its own uploads (remix-references, made by a
          // migration, the same upload the studio does), not the hand-made decision-layer-temp bucket
          // (Charles 2026-11-17: "None of the handed-over files can be used as image references").
          const uploadFailures: string[] = [];
          const uploadedAssets = await Promise.all(
            uploadedFiles.map(async (f, i) => {
              const ext = (f.file.name.split(".").pop() || "bin").replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "bin";
              const storagePath = `${userId}/decision-layer/${timestamp}_${i}.${ext}`;

              const { error: uploadError } = await supabase.storage
                .from("remix-references")
                .upload(storagePath, f.file, { contentType: fileMime(f.file.type, f.file.name) });

              if (uploadError) {
                console.error("Upload error:", uploadError);
                uploadFailures.push(`${f.file.name}: ${uploadError.message}`);
                return null;
              }

              return {
                name: f.file.name,
                content_type: fileMime(f.file.type, f.file.name),
                size: f.file.size,
                type: f.type,
                bucket: "remix-references",
                storagePath,
              };
            }),
          );

          const validAssets = uploadedAssets.filter(Boolean);
          if (uploadFailures.length > 0) {
            setAgentMessages((prev) => [
              ...prev,
              {
                role: "agent",
                content:
                  validAssets.length === 0
                    ? `Your files couldn't be sent to the Remix Studio (${uploadFailures.join("; ")}). Try again, or upload them in the Remix Studio directly.`
                    : `${uploadFailures.length} file(s) couldn't be sent to the Remix Studio and will be missing there: ${uploadFailures.join("; ")}.`,
              },
            ]);
          }

          sessionStorage.setItem(
            "kaizora_remix_session",
            JSON.stringify({
              remixPlan: plan,
              // The detailed remake brief for the studio (written under the plan; null when missing).
              remakeBrief: typeof data.remakeBrief === "string" ? data.remakeBrief : null,
              firstPrompt,
              uploadedAssets: validAssets,
              evaluation,
              creatorContext,
            }),
          );

          // One click: with every file across, the studio opens with the plan (Charles 2026-11-19: "I'm
          // not sure all the buttons are available. The flow has to make sense"). A missing file is
          // said first, and the creator opens the studio once they've read it.
          if (validAssets.length > 0 && uploadFailures.length === 0) {
            router.push("/remix/studio/regenerate/new");
            return;
          }
          setShowButtons(true);
          setButtons(
            validAssets.length > 0
              ? [
                  { id: "open_remix_studio", label: "Open Remix Studio", description: "Start with prefilled prompt" },
                  { id: "create_remix_plan", label: "Create Remix Plan Again", description: "Regenerate the plan" },
                ]
              : [{ id: "create_remix_plan", label: "Try again", description: "Send the files again" }],
          );
        } else {
          throw new Error("No plan came back");
        }
      } catch (error) {
        console.error("Remix plan error:", error);
        setAgentMessages((prev) => [
          ...prev,
          {
            role: "agent",
            content:
              "Something went wrong sending this to the Remix Studio. Try again.",
          },
        ]);
      } finally {
        setIsAgentTyping(false);
        setIsPreparingRemixStudio(false);
      }
      return;
    }

    if (buttonId === "open_remix_studio") {
      router.push("/remix/studio/regenerate/new");
      return;
    }
    if (buttonId === "ask_question_bottom") {
      setShowButtons(false);
      setButtons([]);
      setTimeout(() => inputRef.current?.focus(), 100);
      return;
    }
    if (buttonId === "ask_question") {
      setShowButtons(false);
      setButtons([]);
      setTimeout(() => inputRef.current?.focus(), 100);
      return;
    }
    if (buttonId === "continue_after_improve") {
      setShowButtons(true);
      setButtons([
        {
          id: "proceed_to_publish",
          label: "Publish Asset",
          description: "Publish to KAIZORA",
        },
        {
          id: "create_remix_plan",
          label: "Create Remix Plan",
          description: "AI remix strategy",
        },
        {
          id: "analyze_again",
          label: "Analyze Again",
          description: "Re-run evaluation",
        },
        {
          id: "improve_help",
          label: "Help Me Fix",
          description: "Coaching mode",
        },
      ]);
      return;
    }
    if (buttonId === "start_over") {
      triggerStartOver();
      return;
    }
    if (buttonId === "resume_context") {
      setShowButtons(false);
      setButtons([]);
      setShowInlineInput(false);
      // Pre-fill media type from incoming asset so the flow skips that question
      const knownMediaType = incomingMediaTypeRef.current || handoffMediaType;
      const effectiveMediaType =
        creatorContext.mediaType || knownMediaType || "";
      if (!creatorContext.mediaType && knownMediaType) {
        incomingMediaTypeRef.current = knownMediaType;
        setCreatorContext((prev) =>
          prev.mediaType ? prev : { ...prev, mediaType: knownMediaType },
        );
        const inferredMode = mapContextMediaToFileMode(knownMediaType);
        if (inferredMode) {
          setFileMode((prev) => prev ?? inferredMode);
        }
      }
      // Resume the context question flow from where we left off
      const nextStep = !creatorContext.goal
        ? 0
        : !creatorContext.buyer
          ? 1
          : !effectiveMediaType
            ? 2
            : !creatorContext.timeConstraint
              ? 3
              : !creatorContext.qualityLevel
                ? 4
                : !creatorContext.blocker
                  ? 5
                  : 6;
      if (nextStep === 0) {
        setShowButtons(true);
        setButtons([
          {
            id: "ctx_goal_monetize",
            label: "Monetize",
            description: "Make money from this",
          },
          {
            id: "ctx_goal_worth-continuing",
            label: "Worth Continuing?",
            description: "Should I keep going",
          },
          {
            id: "ctx_goal_pricing-packaging",
            label: "Pricing & Packaging",
            description: "How to price and sell",
          },
          {
            id: "ctx_goal_client-ready",
            label: "Client Ready?",
            description: "Good enough for clients",
          },
          {
            id: "ctx_goal_stuck",
            label: "Stuck & Overwhelmed",
            description: "Don't know what to do",
          },
          {
            id: "ctx_goal_exploring",
            label: "Just Exploring",
            description: "Seeing what's possible",
          },
          { id: "other_option", label: "→ Custom", description: "" },
        ]);
        setAgentMessages((prev) => [
          ...prev,
          {
            role: "agent",
            content:
              "Alright, let's continue.\n\nWhat's your goal with this content?",
          },
        ]);
        speakText(
          "Alright, let's continue. What's your goal with this content?",
        );
      } else if (nextStep === 1) {
        setShowButtons(true);
        setButtons([
          {
            id: "ctx_buyer_product",
            label: "Product",
            description: "Sellable digital asset",
          },
          {
            id: "ctx_buyer_marketing",
            label: "Marketing Asset",
            description: "Promo or ad content",
          },
          {
            id: "ctx_buyer_portfolio",
            label: "Portfolio",
            description: "Showcase my work",
          },
          {
            id: "ctx_buyer_story-world",
            label: "Story World",
            description: "Part of a bigger universe",
          },
          {
            id: "ctx_buyer_client",
            label: "Client Deliverable",
            description: "For a specific client",
          },
          {
            id: "ctx_buyer_social",
            label: "Social Series",
            description: "Ongoing social content",
          },
          { id: "other_option", label: "→ Custom", description: "" },
        ]);
        setAgentMessages((prev) => [
          ...prev,
          {
            role: "agent",
            content:
              "Let's pick up where we left off.\n\nWhat is this content becoming?",
          },
        ]);
        speakText(
          "Let's pick up where we left off. What is this content becoming?",
        );
      } else if (nextStep === 2) {
        setShowButtons(true);
        setButtons([
          {
            id: "ctx_media_images",
            label: "Images",
            description: "Photos, illustrations, graphics",
          },
          {
            id: "ctx_media_video",
            label: "Video",
            description: "Clips, reels, motion",
          },
          {
            id: "ctx_media_audio",
            label: "Audio",
            description: "Music, sound, podcasts",
          },
          {
            id: "ctx_media_text",
            label: "Text",
            description: "Guides, scripts, prompts",
          },
          {
            id: "ctx_media_both",
            label: "Both",
            description: "Images and video",
          },
          {
            id: "ctx_media_audio-video",
            label: "Audio + Video",
            description: "Sound design included",
          },
          {
            id: "ctx_media_mixed",
            label: "Mixed Formats",
            description: "Multiple content types",
          },
        ]);
        setAgentMessages((prev) => [
          ...prev,
          {
            role: "agent",
            content:
              "Back to it.\n\nWhat type of content are you working with?",
          },
        ]);
        speakText("Back to it. What type of content are you working with?");
      } else if (nextStep === 3) {
        setShowButtons(true);
        setButtons([
          {
            id: "ctx_time_under-1-hour",
            label: "Under 1 Hour",
            description: "Quick fixes only",
          },
          {
            id: "ctx_time_few-hours",
            label: "A Few Hours",
            description: "Some room to improve",
          },
          {
            id: "ctx_time_full-day",
            label: "A Full Day",
            description: "Solid work session",
          },
          {
            id: "ctx_time_week-or-more",
            label: "A Week or More",
            description: "Deep refinement",
          },
          {
            id: "ctx_time_no-deadline",
            label: "No Deadline",
            description: "Take as long as needed",
          },
          { id: "other_option", label: "→ Custom", description: "" },
        ]);
        setAgentMessages((prev) => [
          ...prev,
          {
            role: "agent",
            content: "How much time do you have to work on this?",
          },
        ]);
        speakText("How much time do you have to work on this?");
      } else if (nextStep === 4) {
        setShowButtons(true);
        setButtons([
          {
            id: "ctx_quality_learning",
            label: "Learning",
            description: "Still figuring things out",
          },
          {
            id: "ctx_quality_posting",
            label: "Posting",
            description: "Good enough to share",
          },
          {
            id: "ctx_quality_selling",
            label: "Selling",
            description: "Ready to charge money",
          },
          {
            id: "ctx_quality_client",
            label: "Client Level",
            description: "Professional standard",
          },
          {
            id: "ctx_quality_cinema",
            label: "Cinema",
            description: "Highest production value",
          },
          { id: "other_option", label: "→ Custom", description: "" },
        ]);
        setAgentMessages((prev) => [
          ...prev,
          {
            role: "agent",
            content: "Where are you at with your quality right now?",
          },
        ]);
        speakText("Where are you at with your quality right now?");
      } else if (nextStep === 5) {
        setShowButtons(true);
        setButtons([
          {
            id: "ctx_blocker_not-knowing-next",
            label: "Don't Know What's Next",
            description: "",
          },
          {
            id: "ctx_blocker_where-to-sell",
            label: "Don't Know Where to Sell",
            description: "",
          },
          {
            id: "ctx_blocker_pricing",
            label: "Pricing",
            description: "No idea what to charge",
          },
          {
            id: "ctx_blocker_consistency",
            label: "Consistency",
            description: "Things keep drifting",
          },
          {
            id: "ctx_blocker_packaging-time",
            label: "Packaging Takes Forever",
            description: "",
          },
          {
            id: "ctx_blocker_not-good-enough",
            label: "Not Good Enough Yet",
            description: "",
          },
          { id: "other_option", label: "→ Custom", description: "" },
        ]);
        setAgentMessages((prev) => [
          ...prev,
          {
            role: "agent",
            content:
              "Last question — what's the biggest thing holding you back right now?",
          },
        ]);
        speakText(
          "Last question. What's the biggest thing holding you back right now?",
        );
      } else {
        const hasPreloadedFiles = uploadedFiles.length > 0;
        setShowButtons(true);
        setButtons(
          hasPreloadedFiles
            ? [
                {
                  id: "analyze",
                  label: "Analyze",
                  description: "Run evaluation now",
                },
              ]
            : [
                {
                  id: "upload_now",
                  label: "Upload Content",
                  description: "I'm ready to show you",
                },
              ],
        );
        setAgentMessages((prev) => [
          ...prev,
          {
            role: "agent",
            content: hasPreloadedFiles
              ? "All questions answered. Your content is already loaded. Ready to analyze?"
              : "All questions answered. Ready to upload your content?",
          },
        ]);
        speakText(
          hasPreloadedFiles
            ? "All questions answered. Your content is already loaded. Ready to analyze?"
            : "All questions answered. Ready to upload your content?",
        );
      }
      return;
    }

    if (buttonId === "ask_another") {
      setShowButtons(false);
      setButtons([]);
      setShowInlineInput(true);
      setInlineInputValue("");
      setTimeout(() => inlineInputRef.current?.focus(), 100);
      return;
    }
    if (["quality", "consistency", "general"].includes(buttonId))
      setUserType("hobbyist");
    else if (["pricing", "platform", "time"].includes(buttonId))
      setUserType("professional");
    // Update phase based on what was clicked
    if (
      [
        "quality",
        "pricing",
        "platform",
        "time",
        "consistency",
        "general",
      ].includes(buttonId)
    ) {
      setConversationPhase("pain-diagnosis");
    }
    if (buttonId.startsWith("ctx_")) {
      setConversationPhase("pain-diagnosis");
    }
    const newUserMessage = { role: "user" as const, content: choiceMessage };
    if (buttonId.startsWith("ctx_goal_"))
      setCreatorContext((prev) => ({
        ...prev,
        goal: buttonId.replace("ctx_goal_", ""),
      }));
    if (buttonId.startsWith("ctx_buyer_"))
      setCreatorContext((prev) => ({
        ...prev,
        buyer: buttonId.replace("ctx_buyer_", ""),
      }));
    if (buttonId.startsWith("ctx_quality_"))
      setCreatorContext((prev) => ({
        ...prev,
        qualityLevel: buttonId.replace("ctx_quality_", ""),
      }));
    if (buttonId.startsWith("ctx_blocker_"))
      setCreatorContext((prev) => ({
        ...prev,
        blocker: buttonId.replace("ctx_blocker_", ""),
      }));
    if (buttonId.startsWith("ctx_media_"))
      setCreatorContext((prev) => ({
        ...prev,
        mediaType: buttonId.replace("ctx_media_", ""),
      }));
    if (buttonId.startsWith("ctx_time_"))
      setCreatorContext((prev) => ({
        ...prev,
        timeConstraint: buttonId.replace("ctx_time_", ""),
      }));
    setShowButtons(false);
    setButtons([]);
    setAgentMessages((prev) => [...prev, newUserMessage]);
    setIsAgentTyping(true);
    try {
      const response = await fetch("/api/decision-layer/agent-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...agentMessages, newUserMessage],
          phase: conversationPhase,
          userType,
          hasUploadedFiles: uploadedFiles.length > 0,
          hasEvaluation: !!evaluation,
          userIntent,
          evaluation: evaluation || null,
          buttonClicked: buttonId,
          fileCount: uploadedFiles.length,
          creatorContext,
        }),
      });
      const data = await response.json();
      if (data.success) {
        setAgentMessages((prev) => [
          ...prev,
          { role: "agent", content: data.message },
        ]);
        // Only speak API response if NOT in context question flow (next question speaks itself)
        const isContextFlow =
          buttonId.startsWith("ctx_") ||
          buttonId.startsWith("l3_") ||
          buttonId === "context_start" ||
          [
            "quality",
            "pricing",
            "platform",
            "time",
            "consistency",
            "general",
          ].includes(buttonId);
        if (!isContextFlow) {
          speakText(data.message);
        }

        // Force 4-question sequence instead of relying on API buttons
        if (
          conversationPhase === "greeting" ||
          conversationPhase === "pain-diagnosis"
        ) {
          // Build updated context including what was just clicked
          const updatedContext = { ...creatorContext };
          if (buttonId.startsWith("ctx_goal_"))
            updatedContext.goal = buttonId.replace("ctx_goal_", "");
          if (buttonId.startsWith("ctx_buyer_"))
            updatedContext.buyer = buttonId.replace("ctx_buyer_", "");
          if (buttonId.startsWith("ctx_media_"))
            updatedContext.mediaType = buttonId.replace("ctx_media_", "");
          if (buttonId.startsWith("ctx_time_"))
            updatedContext.timeConstraint = buttonId.replace("ctx_time_", "");
          if (buttonId.startsWith("ctx_quality_"))
            updatedContext.qualityLevel = buttonId.replace("ctx_quality_", "");
          if (buttonId.startsWith("ctx_blocker_"))
            updatedContext.blocker = buttonId.replace("ctx_blocker_", "");

          // If an asset is incoming with a known media type, inject it so the
          // flow never asks "what type of content are you working with?".
          const knownMediaType =
            incomingMediaTypeRef.current || handoffMediaType;
          if (!updatedContext.mediaType && knownMediaType) {
            updatedContext.mediaType = knownMediaType;
            incomingMediaTypeRef.current = knownMediaType;
            setCreatorContext((prev) =>
              prev.mediaType ? prev : { ...prev, mediaType: knownMediaType },
            );
            const inferredMode = mapContextMediaToFileMode(knownMediaType);
            if (inferredMode) {
              setFileMode((prev) => prev ?? inferredMode);
            }
          }

          const nextStep = !updatedContext.goal
            ? 0
            : !updatedContext.buyer
              ? 1
              : !updatedContext.mediaType
                ? 2
                : !updatedContext.timeConstraint
                  ? 3
                  : !updatedContext.qualityLevel
                    ? 4
                    : !updatedContext.blocker
                      ? 5
                      : 6;
          if (nextStep === 0) {
            setShowButtons(true);
            setButtons([
              {
                id: "ctx_goal_monetize",
                label: "Monetize",
                description: "Make money from this",
              },
              {
                id: "ctx_goal_worth-continuing",
                label: "Worth Continuing?",
                description: "Should I keep going",
              },
              {
                id: "ctx_goal_pricing-packaging",
                label: "Pricing & Packaging",
                description: "How to price and sell",
              },
              {
                id: "ctx_goal_client-ready",
                label: "Client Ready?",
                description: "Good enough for clients",
              },
              {
                id: "ctx_goal_stuck",
                label: "Stuck & Overwhelmed",
                description: "Don't know what to do",
              },
              {
                id: "ctx_goal_exploring",
                label: "Just Exploring",
                description: "Seeing what's possible",
              },
              { id: "other_option", label: "→ Custom", description: "" },
            ]);
            setAgentMessages((prev) => [
              ...prev,
              {
                role: "agent",
                content:
                  "Got it. Now let me understand your situation.\n\nWhat's your goal with this content?",
              },
            ]);
            setContextStep(1);
            speakText(
              "Got it. Now let me understand your situation. What's your goal with this content?",
            );
          } else if (nextStep === 1) {
            setShowButtons(true);
            setButtons([
              {
                id: "ctx_buyer_product",
                label: "Product",
                description: "Sellable digital asset",
              },
              {
                id: "ctx_buyer_marketing",
                label: "Marketing Asset",
                description: "Promo or ad content",
              },
              {
                id: "ctx_buyer_portfolio",
                label: "Portfolio",
                description: "Showcase my work",
              },
              {
                id: "ctx_buyer_story-world",
                label: "Story World",
                description: "Part of a bigger universe",
              },
              {
                id: "ctx_buyer_client",
                label: "Client Deliverable",
                description: "For a specific client",
              },
              {
                id: "ctx_buyer_social",
                label: "Social Series",
                description: "Ongoing social content",
              },
              { id: "other_option", label: "→ Custom", description: "" },
            ]);
            setAgentMessages((prev) => [
              ...prev,
              { role: "agent", content: "What is this content becoming?" },
            ]);
            setContextStep(2);
            speakText("What is this content becoming?");
          } else if (nextStep === 2) {
            setShowButtons(true);
            setButtons([
              {
                id: "ctx_media_images",
                label: "Images",
                description: "Photos, illustrations, graphics",
              },
              {
                id: "ctx_media_video",
                label: "Video",
                description: "Clips, reels, motion",
              },
              {
                id: "ctx_media_audio",
                label: "Audio",
                description: "Music, sound, podcasts",
              },
              {
                id: "ctx_media_text",
                label: "Text",
                description: "Guides, scripts, prompts",
              },
            ]);
            setAgentMessages((prev) => [
              ...prev,
              {
                role: "agent",
                content: "What type of content are you working with?",
              },
            ]);
            setContextStep(3);
            speakText("What type of content are you working with?");
          } else if (nextStep === 3) {
            setShowButtons(true);
            setButtons([
              {
                id: "ctx_time_under-1-hour",
                label: "Under 1 Hour",
                description: "Quick fixes only",
              },
              {
                id: "ctx_time_few-hours",
                label: "A Few Hours",
                description: "Some room to improve",
              },
              {
                id: "ctx_time_full-day",
                label: "A Full Day",
                description: "Solid work session",
              },
              {
                id: "ctx_time_week-or-more",
                label: "A Week or More",
                description: "Deep refinement",
              },
              {
                id: "ctx_time_no-deadline",
                label: "No Deadline",
                description: "Take as long as needed",
              },
              { id: "other_option", label: "→ Custom", description: "" },
            ]);
            setAgentMessages((prev) => [
              ...prev,
              {
                role: "agent",
                content: "How much time do you usually spend on this?",
              },
            ]);
            setContextStep(4);
            speakText("How much time do you usually spend on this?");
          } else if (nextStep === 4) {
            setShowButtons(true);
            setButtons([
              {
                id: "ctx_quality_learning",
                label: "Learning",
                description: "Still figuring things out",
              },
              {
                id: "ctx_quality_posting",
                label: "Posting",
                description: "Good enough to share",
              },
              {
                id: "ctx_quality_selling",
                label: "Selling",
                description: "Ready to charge money",
              },
              {
                id: "ctx_quality_client",
                label: "Client Level",
                description: "Professional standard",
              },
              {
                id: "ctx_quality_cinema",
                label: "Cinema",
                description: "Highest production value",
              },
              { id: "other_option", label: "→ Custom", description: "" },
            ]);
            setAgentMessages((prev) => [
              ...prev,
              {
                role: "agent",
                content: "Where are you at with your quality right now?",
              },
            ]);
            setContextStep(5);
            speakText("Where are you at with your quality right now?");
          } else if (nextStep === 5) {
            setShowButtons(true);
            setButtons([
              {
                id: "ctx_blocker_not-knowing-next",
                label: "Don't Know What's Next",
                description: "",
              },
              {
                id: "ctx_blocker_where-to-sell",
                label: "Don't Know Where to Sell",
                description: "",
              },
              {
                id: "ctx_blocker_pricing",
                label: "Pricing",
                description: "No idea what to charge",
              },
              {
                id: "ctx_blocker_consistency",
                label: "Video Consistency",
                description: "Things keep drifting",
              },
              {
                id: "ctx_blocker_packaging-time",
                label: "Packaging Takes Forever",
                description: "",
              },
              {
                id: "ctx_blocker_not-good-enough",
                label: "Not Good Enough Yet",
                description: "",
              },
              { id: "other_option", label: "→ Custom", description: "" },
            ]);
            setAgentMessages((prev) => [
              ...prev,
              {
                role: "agent",
                content:
                  "Last question — what's the biggest thing holding you back right now?",
              },
            ]);
            setContextStep(6);
            speakText(
              "Last question. What's the biggest thing holding you back right now?",
            );
          } else {
            // Auto-set fileMode from Q3 media type
            const media = updatedContext.mediaType || "";
            if (media === "images") {
              setFileMode("image");
            } else if (media === "video") {
              setFileMode("video");
            } else if (media === "audio") {
              setFileMode("audio");
            } else if (media === "text") {
              setFileMode("text");
            }
            // media === "both" or "mixed" → fileMode stays null, user picks

            // Auto-show upload area
            const hasPreloadedFiles = uploadedFiles.length > 0;
            setShowUploadArea(true);
            setHasAskedPreQuestion(true);
            setConversationPhase("awaiting-upload");
            if (hasPreloadedFiles) {
              setShowButtons(true);
              setButtons([
                {
                  id: "analyze",
                  label: "Analyze",
                  description: "Run evaluation now",
                },
              ]);
            } else {
              setShowButtons(false);
              setButtons([]);
            }

            setAgentMessages((prev) => [
              ...prev,
              {
                role: "agent",
                content: `Here's what I understand:\n\n→ Goal: ${updatedContext.goal || "not set"}\n→ Content type: ${updatedContext.buyer || "not set"}\n→ Media: ${updatedContext.mediaType || "not set"}\n→ Time available: ${updatedContext.timeConstraint || "not set"}\n→ Quality level: ${updatedContext.qualityLevel || "not set"}\n→ Blocker: ${updatedContext.blocker || "not set"}\n\nI'll use all of this to give you a tailored evaluation. ${hasPreloadedFiles ? "Click Analyze when you're ready." : "Upload your content when you're ready."}`,
              },
            ]);
            speakText(
              `Here's what I understand. Your goal is ${updatedContext.goal || "not set"}. Content type: ${updatedContext.buyer || "not set"}. Media: ${updatedContext.mediaType || "not set"}. Time available: ${updatedContext.timeConstraint || "not set"}. Quality level: ${updatedContext.qualityLevel || "not set"}. Blocker: ${updatedContext.blocker || "not set"}. ${hasPreloadedFiles ? "Click Analyze when you're ready." : "Upload your content when you're ready."}`,
            );
          }
        } else {
          // Outside the greeting/pre-decision flow, use API buttons as normal
          setShowButtons(data.showButtons || false);
          setButtons(data.buttons || []);
        }
      }
    } catch (error) {
      console.error("Button click error:", error);
    } finally {
      setIsAgentTyping(false);
    }
  };

  //
  const sendInlineQuestion = async () => {
    if (otherTargetField) {
      const value = inlineInputValue.trim();
      setCreatorContext((prev) => ({ ...prev, [otherTargetField]: value }));
      setOtherTargetField(null);
      setInlineInputValue("");
      setShowInlineInput(false);
      handleButtonClick(
        `ctx_${otherTargetField === "buyer" ? "buyer" : otherTargetField === "mediaType" ? "media" : otherTargetField === "timeConstraint" ? "time" : otherTargetField === "qualityLevel" ? "quality" : otherTargetField === "blocker" ? "blocker" : "goal"}_${value.toLowerCase().replace(/\s+/g, "-")}`,
      );
      return;
    }
    if (!inlineInputValue.trim()) return;
    unlockAudio();
    const message = inlineInputValue.trim();
    setInlineInputValue("");
    setShowInlineInput(false);

    const newUserMessage = { role: "user" as const, content: message };
    setAgentMessages((prev) => [...prev, newUserMessage]);
    setIsAgentTyping(true);
    logDecisionLayerInput("inline-question-send", {
      message,
      phase: conversationPhase,
      hasUploadedFiles: uploadedFiles.length > 0,
      hasEvaluation: !!evaluation,
      creatorContext,
    });
    scrollDecisionLayerToBottom("inline-question-send");

    try {
      const response = await fetch("/api/decision-layer/agent-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...agentMessages, newUserMessage],
          phase: conversationPhase,
          hasUploadedFiles: uploadedFiles.length > 0,
          hasEvaluation: !!evaluation,
          userIntent,
          evaluation: evaluation || null,
          creatorContext,
          freeFormDuringContext: true,
          streaming: true,
        }),
      });
      logDecisionLayerInput("inline-question-request-sent", {
        modelTarget: "lite",
        streaming: true,
        responseStatus: response.status,
        phase: conversationPhase,
      });

      if (response.headers.get("X-Kaizora-Stream") === "1") {
        setAgentMessages((prev) => [...prev, { role: "agent", content: "" }]);
        scrollDecisionLayerToBottom("inline-question-stream-open");
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let fullText = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          fullText += decoder.decode(value, { stream: true });
          setAgentMessages((prev) => {
            const updated = [...prev];
            updated[updated.length - 1] = { role: "agent", content: fullText };
            return updated;
          });
        }
        logDecisionLayerInput("inline-question-stream-complete", {
          responsePreview: fullText.slice(0, 200),
          responseLength: fullText.length,
        });
        setIsAgentTyping(false);
        speakText(fullText);
        setShowButtons(true);
        setButtons([
          {
            id: "resume_context",
            label: "Continue",
            description: "Back to the questions",
          },
          {
            id: "ask_another",
            label: "Ask Another",
            description: "I have more questions",
          },
        ]);
      } else {
        const data = await response.json();
        if (data.success) {
          logDecisionLayerInput("inline-question-json-response", {
            responsePreview: data.message?.slice(0, 200),
          });
          setAgentMessages((prev) => [
            ...prev,
            { role: "agent", content: data.message },
          ]);
          setIsAgentTyping(false);
          speakText(data.message);
          setShowButtons(true);
          setButtons([
            {
              id: "resume_context",
              label: "Continue",
              description: "Back to the questions",
            },
            {
              id: "ask_another",
              label: "Ask Another",
              description: "I have more questions",
            },
          ]);
        }
      }
    } catch (error) {
      console.error("Inline question error:", error);
      setIsAgentTyping(false);
    }
  };
  //
  const sendToAgent = async (message: string) => {
    if (!message.trim()) return;
    unlockAudio();
    const newUserMessage = { role: "user" as const, content: message };
    setAgentMessages((prev) => [...prev, newUserMessage]);
    setUserMessage("");
    setIsAgentTyping(true);
    logDecisionLayerInput("send-message", {
      message,
      phase: conversationPhase,
      hasUploadedFiles: uploadedFiles.length > 0,
      hasEvaluation: !!evaluation,
      creatorContext,
      userIntent,
    });
    scrollDecisionLayerToBottom("send-message");
    try {
      // Determine if we're in context question flow
      const isInContextFlow =
        conversationPhase === "greeting" ||
        conversationPhase === "pain-diagnosis";

      const response = await fetch("/api/decision-layer/agent-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...agentMessages, newUserMessage],
          phase: conversationPhase,
          hasUploadedFiles: uploadedFiles.length > 0,
          hasEvaluation: !!evaluation,
          userIntent,
          evaluation: evaluation || null,
          creatorContext,
          freeFormDuringContext: isInContextFlow,
          streaming: true,
        }),
      });
      logDecisionLayerInput("agent-chat-request-sent", {
        modelTarget: "lite",
        streaming: true,
        responseStatus: response.status,
        phase: conversationPhase,
      });

      if (response.headers.get("X-Kaizora-Stream") === "1") {
        // ── Streaming path: text appears as model generates it ──
        setAgentMessages((prev) => [...prev, { role: "agent", content: "" }]);
        scrollDecisionLayerToBottom("agent-chat-stream-open");
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let fullText = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          fullText += decoder.decode(value, { stream: true });
          setAgentMessages((prev) => {
            const updated = [...prev];
            updated[updated.length - 1] = { role: "agent", content: fullText };
            return updated;
          });
        }
        logDecisionLayerInput("agent-chat-stream-complete", {
          responsePreview: fullText.slice(0, 200),
          responseLength: fullText.length,
        });
        setIsAgentTyping(false);
        speakText(fullText);
        if (isInContextFlow) {
          setShowButtons(true);
          setButtons([
            {
              id: "resume_context",
              label: "Continue",
              description: "Back to the questions",
            },
            {
              id: "ask_another",
              label: "Ask Another",
              description: "I have more questions",
            },
          ]);
        } else if (conversationPhase === "companion" && evaluation) {
          setShowButtons(true);
          setButtons([
            {
              id: "proceed_to_publish",
              label: "Publish Asset",
              description: "Publish to KAIZORA",
            },
            {
              id: "analyze_again",
              label: "Analyze Again",
              description: "Re-run evaluation",
            },
            {
              id: "improve_help",
              label: "Help Me Fix",
              description: "Coaching mode",
            },
          ]);
        } else if (conversationPhase === "awaiting-upload") {
          setShowButtons(true);
          setButtons([
            {
              id: "upload_now",
              label: "Upload Content",
              description: "I'm ready to show you",
            },
          ]);
        }
      } else {
        // ── JSON fallback ──
        const data = await response.json();
        if (data.success) {
          logDecisionLayerInput("agent-chat-json-response", {
            responsePreview: data.message?.slice(0, 200),
          });
          setAgentMessages((prev) => [
            ...prev,
            { role: "agent", content: data.message },
          ]);
          setIsAgentTyping(false);
          speakText(data.message);
        }
      }
    } catch (error) {
      setAgentMessages((prev) => [
        ...prev,
        {
          role: "agent",
          content: "I'm having trouble responding. Please try again.",
        },
      ]);
      setIsAgentTyping(false);
    }
  };
  // ─── File upload ──────────────────────────────────────────────────────
  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement> | { target: { files: FileList } },
    options?: { autoAnalyze?: boolean; source?: "manual" | "incoming_handoff" },
  ) => {
    const files = Array.from(e.target.files || []);
    const newFiles = await validateAndPrepareFiles(files);
    if (newFiles.length === 0) return;
    const updated = [...uploadedFiles, ...newFiles].slice(
      0,
      UPLOAD_LIMITS.maxTotalAssets,
    );
    setUploadedFiles(updated);
    setFileHash(computeFileHash(updated));
    setStepProgress((prev) => Math.max(prev, 10));
    const shouldAutoAnalyze = options?.autoAnalyze !== false;
    if (shouldAutoAnalyze) {
      void runEvaluation(updated);
    } else {
      void logHandoffToTerminal(
        "decision_layer_file_loaded_waiting_for_analyze",
        {
          source: options?.source || "manual",
          count: updated.length,
          analysisMode,
        },
      );
    }
    // Run client-side signal extraction
    Promise.all(updated.map((f) => extractSignals(f.file))).then((signals) => {
      setClientSignals(signals);
    });
  };
  const removeFile = (index: number) => {
    const removed = uploadedFiles[index];
    if (removed?.preview) URL.revokeObjectURL(removed.preview);
    const updated = uploadedFiles.filter((_, i) => i !== index);
    setUploadedFiles(updated);
    setFileHash(computeFileHash(updated));
  };
  // ─── Run evaluation ───────────────────────────────────────────────────
  const runEvaluation = async (filesToUse?: UploadedFile[]) => {
    const files = filesToUse || uploadedFiles;
    setIsAnalyzing(true);
    setStepProgress(15);
    setError("");
    setRunFailed(false);
    setAnalysisApiInfo(null);
    scheduleAnalysisStatusLog(fileMode);
    startAnalysisTimer();
    setConversationPhase("extracting-media");
    // AI-generated upload acknowledgment
    try {
      const fileType =
        fileMode === "video"
          ? "video"
          : fileMode === "audio"
            ? "audio"
            : fileMode === "text"
              ? "text"
              : "image";
      const ackResponse = await fetch("/api/decision-layer/agent-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: agentMessages,
          phase: "extracting-media",
          hasUploadedFiles: true,
          hasEvaluation: false,
          userIntent,
          fileCount: uploadedFiles.length,
          creatorContext,
          buttonClicked: `ack_upload_${fileType}`,
        }),
      });
      const ackData = await ackResponse.json();
      if (ackData.success && ackData.message) {
        setAgentMessages((prev) => [
          ...prev,
          { role: "agent", content: ackData.message },
        ]);
        speakText(ackData.message);
        await new Promise((r) =>
          setTimeout(r, analysisMode === "fast" ? 250 : 1500),
        );
      }
    } catch (e) {
      console.error("Upload ack error:", e);
    }

    // One more try only after a quick failure (a dropped upload): a run that failed after minutes is not
    // run again on its own (Charles 2026-11-19: "The analysis took 13 minutes"; three full tries could).
    const maxRetries = fileMode === "video" ? 2 : 1;
    const QUICK_FAILURE_MS = 30_000;
    // The server stops a run at its own limit (8 minutes, Charles 2026-11-21); this only catches a
    // connection that never answers.
    const CLIENT_LIMIT_MS = VIDEO_ANALYSIS_LIMIT_MS + 60_000;

    const buildFormData = async () => {
      const formData = new FormData();
      files.forEach((item) => formData.append("files", item.file));
      if (customPrompt.trim()) formData.append("customPrompt", customPrompt);
      if (userIntent) formData.append("userIntent", userIntent);
      formData.append("creatorContext", JSON.stringify(creatorContext));
      formData.append("conversationContext", JSON.stringify(agentMessages));
      formData.append(
        "userConcern",
        buttons.find((b) => b.id)?.id || "general",
      );
      if (clientSignals.length > 0) {
        formData.append("clientSignals", JSON.stringify(clientSignals));
      }
      formData.append("analysisMode", analysisMode);
      // Add userId for credit deduction
      const {
        data: { user },
      } = await supabase.auth.getUser();
      formData.append("userId", user?.id || "anonymous");
      return formData;
    };

    const fetchWithTimeout = async (
      url: string,
      formData: FormData,
    ): Promise<Response> => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), CLIENT_LIMIT_MS);
      try {
        // The session proves who is running it; a run opened from an Enterprise client is the workspace's.
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const clientId = new URLSearchParams(window.location.search).get("client");
        if (clientId && !formData.has("client_id")) formData.append("client_id", clientId);
        return await fetch(url, {
          method: "POST",
          body: formData,
          signal: controller.signal,
          headers: {
            ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
            ...(clientId ? workspaceHeaders() : {}),
          },
        });
      } finally {
        window.clearTimeout(timer);
      }
    };

    const apiUrl =
      fileMode === "video"
        ? "/api/decision-layer-video/evaluate"
        : fileMode === "audio"
          ? "/api/decision-layer-audio/evaluate"
          : fileMode === "text"
            ? "/api/decision-layer-text/evaluate"
            : "/api/decision-layer/evaluate";

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const attemptStartedAt = clockNow();
      try {
        if (attempt > 1) {
          // Notify user of retry
          setAgentMessages((prev) => [
            ...prev,
            {
              role: "agent",
              content: `Frame extraction failed. Retrying... (attempt ${attempt}/${maxRetries})`,
            },
          ]);
          // Brief delay before retry
          await new Promise((r) => setTimeout(r, 2000));
        }

        const formData = await buildFormData();
        const response = await fetchWithTimeout(apiUrl, formData);
        // The route charges before it responds, so the balance is already final.
        notifyCreditsChanged();
        const data = await response.json();

        // The answer comes through a heartbeat: its real status is inside it (lib/heartbeatResponse.ts).
        if (failedAnswer(response, data)) {
          const apiInfo = extractAnalysisApiInfo(data, apiUrl);
          setAnalysisApiInfo(apiInfo);
          if (apiInfo.statusLog && apiInfo.statusLog.length > 0) {
            clearAnalysisStatusTimers();
            setAnalysisStatusLog(apiInfo.statusLog);
          }
          if (data.creditError) {
            const message = buildErrorMessage(
              data,
              "Failed to evaluate content",
            );
            stopAnalysisTimer();
            setError(message);
            setRunFailed(true);
            setIsAnalyzing(false);
            clearAnalysisStatusTimers();
            showToast("error", message);
            setAgentMessages((prev) => [
              ...prev,
              { role: "agent", content: message },
            ]);
            return;
          }
          throw new Error(
            buildErrorMessage(data, "Failed to evaluate content"),
          );
        }

        if (data.success && data.evaluation) {
          setEvaluation(data.evaluation);
          setEvaluationFileHash(fileHash);
          const apiInfo = extractAnalysisApiInfo(data, apiUrl);
          setAnalysisApiInfo(apiInfo);
          clearAnalysisStatusTimers();
          setAnalysisStatusLog(
            apiInfo.statusLog && apiInfo.statusLog.length > 0
              ? apiInfo.statusLog
              : [],
          );
          stopAnalysisTimer();
          setIsAnalyzing(false);
          return; // Success — exit
        } else {
          throw new Error("Invalid response from server");
        }
      } catch (err: any) {
        const isTimeout = err?.name === "AbortError";
        const isLastAttempt =
          attempt === maxRetries ||
          isTimeout ||
          clockNow() - attemptStartedAt > QUICK_FAILURE_MS;

        if (isLastAttempt) {
          console.error("Evaluation error after all retries:", err);
          const message = isTimeout
            ? "The analysis took too long and was stopped. Try again, or try a shorter clip."
            : err.message || "Failed to evaluate content. Please try again.";
          stopAnalysisTimer();
          setError(message);
          setRunFailed(true);
          clearAnalysisStatusTimers();
          showToast("error", message);
          setAgentMessages((prev) => [
            ...prev,
            {
              role: "agent",
              content: isTimeout
                ? "The analysis timed out. This can happen with large video files. Try a shorter clip or try again in a moment."
                : "I wasn't able to complete the analysis. Let's try again — sometimes it just needs another attempt.",
            },
          ]);
          setShowButtons(true);
          setButtons([
            {
              id: "analyze",
              label: "Try Again",
              description: "Re-run evaluation",
            },
          ]);
          break;
        } else {
          console.warn(`Attempt ${attempt} failed:`, err.message);
        }
      }
    }

    stopAnalysisTimer();
    setIsAnalyzing(false);
    clearAnalysisStatusTimers();
  };
  const cancelStartOver = () => {
    if (startOverIntervalRef.current)
      clearInterval(startOverIntervalRef.current);
    startOverIntervalRef.current = null;
    setStartOverActive(false);
    setStartOverProgress(0);
  };

  const triggerStartOver = () => {
    if (startOverActive) {
      cancelStartOver();
      return;
    }
    setStartOverActive(true);
    setStartOverProgress(0);
    let progress = 0;
    startOverIntervalRef.current = setInterval(() => {
      progress += 2;
      setStartOverProgress(progress);
      if (progress >= 100) {
        if (startOverIntervalRef.current)
          clearInterval(startOverIntervalRef.current);
        startOverIntervalRef.current = null;
        setStartOverActive(false);
        setStartOverProgress(0);
        reset();
      }
    }, 30);
  };

  // ─── Start screen → analysis ───────────────────────────────────────
  // Everything the step-by-step chat collected, set at once; the analysis runs on the next render
  // (runEvaluation reads the mode, context and files from state).
  const startFromQuickStart = (input: QuickStartInput) => {
    const prepared: UploadedFile[] = input.files.map((file, i) => {
      const pdf = isPdfFile(file);
      const text = !pdf && isPrimaryTypeForMode(file, "text");
      return {
        file,
        preview: pdf || text ? null : URL.createObjectURL(file),
        type: pdf ? "pdf" : text ? "text" : file.type.split("/")[0],
        role: i === 0 ? "primary" : "supporting",
      };
    });
    const context = { ...creatorContext, ...input.context, mediaType: mediaTypeFor(input.mode) };
    setFileMode(input.mode);
    setAnalysisMode(input.analysisMode);
    setCreatorContext(context);
    if (input.words) {
      setUserIntent(input.words);
      setCustomPrompt(input.words);
    }
    setHasAskedPreQuestion(true);
    setContextStep(6);
    setShowButtons(false);
    setButtons([]);
    setShowUploadArea(true);
    setAgentMessages((prev) => [
      ...prev,
      { role: "user", content: briefMessage(context, input.words, prepared.map((f) => f.file.name)) },
    ]);
    setUploadedFiles(prepared);
    setFileHash(computeFileHash(prepared));
    setStepProgress((prev) => Math.max(prev, 15));
    setConversationPhase("extracting-media");
    setQuickStartOpen(false);
    pendingQuickRunRef.current = prepared;
    setQuickRunTick((t) => t + 1);
    Promise.all(prepared.map((f) => extractSignals(f.file))).then((signals) => setClientSignals(signals));
  };
  useEffect(() => {
    const files = pendingQuickRunRef.current;
    if (!files) return;
    pendingQuickRunRef.current = null;
    void runEvaluation(files);
    // runEvaluation is this render's (it reads the state set with the files).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickRunTick]);

  const reset = () => {
    uploadedFiles.forEach((f) => {
      if (f.preview) URL.revokeObjectURL(f.preview);
    });
    sessionStorage.removeItem("kz_dl_session");
    void forgetKeptFiles();
    setQuickStartOpen(true);
    setUploadedFiles([]);
    setCustomPrompt("");
    setEvaluation(null);
    setError("");
    setRunFailed(false);
    setToast(null);
    setUserIntent("");
    setConversationPhase("greeting");
    setFileMode(null);
    setShowUploadArea(false);
    setHasAskedPreQuestion(false);
    setAgentMessages([{ role: "agent", content: RETURN_MESSAGE }]);
    setShowButtons(true);
    setCreatorContext({});
    setStepProgress(0);
    setContextStep(0);
    setShowInlineInput(false);
    setShowOtherInline(false);
    setIsPreparingRemixStudio(false);
    setInlineInputValue("");
    setFileHash("");
    setEvaluationFileHash("");
    setAnalysisElapsedMs(0);
    setAnalysisApiInfo(null);
    setClientSignals([]);
    setLocalDescription("");
    setEvaluationMessageIndex(-1);
    setButtons([
      { id: "quality", label: "Quality", description: "is it good enough?" },
      {
        id: "pricing",
        label: "Pricing",
        description: "I don't know what to charge",
      },
      {
        id: "platform",
        label: "Where to sell",
        description: "no idea where this fits",
      },
      { id: "time", label: "Time to package", description: "it takes forever" },
      {
        id: "consistency",
        label: "Consistency",
        description: "things keep drifting",
      },
      { id: "general", label: "Everything feels stuck", description: "" },
    ]);
  };
  // ─── Proceed to publish ───────────────────────────────────────────────
  const proceedToPublish = async () => {
    if (!evaluation) return;
    const filesData = await Promise.all(
      uploadedFiles.map(async (f) => {
        const base64 = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.readAsDataURL(f.file);
        });
        return { name: f.file.name, type: f.type, size: f.file.size, base64 };
      }),
    );
    sessionStorage.setItem(
      "decisionLayerData",
      JSON.stringify({
        evaluation,
        context: {
          contentType:
            creatorContext.mediaType === "images"
              ? "image"
              : creatorContext.mediaType || "image",
          targetAudience: creatorContext.buyer || "",
          qualityLevel: creatorContext.qualityLevel || "balanced",
        },
        uploadedFiles: filesData,
      }),
    );
    router.push("/creator/assets/create");
  };
  // The file added again to a decision that came back without it (another browser, or a day later):
  // shown and sent to the Remix Studio. The decision stays (it is the creator's own file).
  const addFilesAgain = (files: File[]) => {
    const prepared: UploadedFile[] = files.map((file, i) => {
      const pdf = isPdfFile(file);
      const text = !pdf && isPrimaryTypeForMode(file, "text");
      return {
        file,
        preview: pdf || text ? null : URL.createObjectURL(file),
        type: pdf ? "pdf" : text ? "text" : file.type.split("/")[0],
        role: i === 0 ? "primary" : "supporting",
      };
    });
    setUploadedFiles(prepared);
  };
  // ─── File hashing for stale detection ─────────────────────────────
  const computeFileHash = fileSetHash;
  const isPdfFile = (file: File) => {
    const isMimePdf = file.type === "application/pdf";
    const hasPdfExt = file.name.toLowerCase().endsWith(".pdf");
    return isMimePdf || hasPdfExt;
  };
  const isTextFile = (file: File) => {
    const textTypes = [
      "text/plain",
      "text/markdown",
      "text/csv",
      "text/html",
      "text/rtf",
      "application/json",
    ];
    const textExts = [
      ".txt",
      ".md",
      ".markdown",
      ".csv",
      ".json",
      ".html",
      ".rtf",
      ".log",
    ];
    return (
      textTypes.some((t) => file.type.includes(t)) ||
      textExts.some((ext) => file.name.toLowerCase().endsWith(ext))
    );
  };
  const isPrimaryTypeForMode = (
    file: File,
    mode: "image" | "video" | "audio" | "text",
  ) =>
    mode === "text"
      ? isTextFile(file) || isPdfFile(file)
      : file.type.startsWith(`${mode}/`);
  const getVideoDurationSeconds = (file: File): Promise<number> => {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const video = document.createElement("video");
      video.preload = "metadata";
      video.onloadedmetadata = () => {
        resolve(video.duration || 0);
        URL.revokeObjectURL(url);
      };
      video.onerror = () => {
        resolve(0);
        URL.revokeObjectURL(url);
      };
      video.src = url;
    });
  };
  const validateAndPrepareFiles = async (
    selectedFiles: File[],
  ): Promise<UploadedFile[]> => {
    if (!fileMode) {
      setError(
        "Choose a primary content type first (image, video, audio, or text).",
      );
      return [];
    }

    const prepared: UploadedFile[] = [];
    const errors: string[] = [];
    let primaryCount = uploadedFiles.filter((f) => f.role === "primary").length;
    let supportingCount = uploadedFiles.filter(
      (f) => f.role === "supporting",
    ).length;

    for (const file of selectedFiles) {
      const isPrimaryType = isPrimaryTypeForMode(file, fileMode);
      const isPdf = isPdfFile(file);

      if (!isPrimaryType && !isPdf) {
        errors.push(
          `${file.name}: unsupported type for ${fileMode} evaluation. Upload ${fileMode} files and optional PDF docs only.`,
        );
        continue;
      }

      const role: "primary" | "supporting" =
        isPrimaryType && primaryCount < UPLOAD_LIMITS.maxPrimaryAssets
          ? "primary"
          : "supporting";

      if (role === "supporting" && primaryCount === 0) {
        errors.push(
          `${file.name}: add one primary ${fileMode} file before supporting assets.`,
        );
        continue;
      }

      if (
        role === "primary" &&
        primaryCount >= UPLOAD_LIMITS.maxPrimaryAssets
      ) {
        errors.push(
          `Only ${UPLOAD_LIMITS.maxPrimaryAssets} primary asset is allowed.`,
        );
        continue;
      }

      if (
        role === "supporting" &&
        supportingCount >= UPLOAD_LIMITS.maxSupportingAssets
      ) {
        errors.push(
          `You can upload up to ${UPLOAD_LIMITS.maxSupportingAssets} supporting assets.`,
        );
        continue;
      }

      const maxSizeBytes = isPdf
        ? UPLOAD_LIMITS.pdfBytes
        : isPrimaryTypeForMode(file, "video")
          ? UPLOAD_LIMITS.videoBytes
          : isPrimaryTypeForMode(file, "audio")
            ? UPLOAD_LIMITS.audioBytes
            : isPrimaryTypeForMode(file, "text")
              ? UPLOAD_LIMITS.textBytes
              : UPLOAD_LIMITS.imageBytes;

      if (file.size > maxSizeBytes) {
        errors.push(
          `${file.name}: exceeds ${(maxSizeBytes / MB).toFixed(0)}MB limit.`,
        );
        continue;
      }

      if (isPrimaryTypeForMode(file, "video")) {
        const duration = await getVideoDurationSeconds(file);
        if (duration > 0 && duration > UPLOAD_LIMITS.maxVideoDurationSeconds) {
          errors.push(
            `${file.name}: exceeds ${UPLOAD_LIMITS.maxVideoDurationSeconds}s video duration limit.`,
          );
          continue;
        }
      }

      if (isPrimaryTypeForMode(file, "image")) {
        try {
          await validateImageFile(file);
        } catch (error: any) {
          errors.push(
            `${file.name}: ${error?.message || "image does not meet upload requirements."}`,
          );
          continue;
        }
      }

      const isText = isPrimaryTypeForMode(file, "text");
      prepared.push({
        file,
        preview: isPdf || isText ? null : URL.createObjectURL(file),
        type: isPdf ? "pdf" : isText ? "text" : file.type.split("/")[0],
        role,
      });
      if (role === "primary") primaryCount += 1;
      else supportingCount += 1;
      if (primaryCount + supportingCount >= UPLOAD_LIMITS.maxTotalAssets) break;
    }

    if (
      selectedFiles.length + uploadedFiles.length >
      UPLOAD_LIMITS.maxTotalAssets
    ) {
      errors.push(
        `Max ${UPLOAD_LIMITS.maxTotalAssets} files per evaluation (1 primary + up to ${UPLOAD_LIMITS.maxSupportingAssets} supporting).`,
      );
    }

    if (errors.length > 0) {
      setError(errors[0]);
      showToast("error", errors[0]);
    } else {
      setError("");
    }

    return prepared;
  };
  // ─── Client-side signal extraction ────────────────────────────────
  const extractSignals = async (file: File): Promise<any> => {
    const signals: any = {
      fileName: file.name,
      fileSize: file.size,
      fileSizeMB: (file.size / (1024 * 1024)).toFixed(2),
      mimeType: file.type,
      isImage: file.type.startsWith("image/"),
      isVideo: file.type.startsWith("video/"),
      isText: isTextFile(file),
    };

    if (file.type.startsWith("image/")) {
      try {
        const bitmap = await createImageBitmap(file);
        signals.width = bitmap.width;
        signals.height = bitmap.height;
        signals.aspectRatio = (bitmap.width / bitmap.height).toFixed(2);
        signals.megapixels = ((bitmap.width * bitmap.height) / 1000000).toFixed(
          1,
        );

        // Resolution quality
        const mp = (bitmap.width * bitmap.height) / 1000000;
        signals.resolutionLabel =
          mp >= 8
            ? "Very High"
            : mp >= 4
              ? "High"
              : mp >= 2
                ? "Good"
                : mp >= 1
                  ? "Moderate"
                  : "Low";

        // Orientation
        signals.orientation =
          bitmap.width > bitmap.height
            ? "landscape"
            : bitmap.height > bitmap.width
              ? "portrait"
              : "square";

        // Basic color analysis via canvas sampling
        const canvas = document.createElement("canvas");
        const sampleSize = 64;
        canvas.width = sampleSize;
        canvas.height = sampleSize;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, sampleSize, sampleSize);
          const imageData = ctx.getImageData(0, 0, sampleSize, sampleSize);
          const data = imageData.data;

          let totalR = 0,
            totalG = 0,
            totalB = 0;
          let totalBrightness = 0;
          let darkPixels = 0,
            lightPixels = 0;
          let saturationSum = 0;
          const pixelCount = data.length / 4;

          for (let i = 0; i < data.length; i += 4) {
            const r = data[i],
              g = data[i + 1],
              b = data[i + 2];
            totalR += r;
            totalG += g;
            totalB += b;

            const brightness = r * 0.299 + g * 0.587 + b * 0.114;
            totalBrightness += brightness;
            if (brightness < 60) darkPixels++;
            if (brightness > 200) lightPixels++;

            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const sat = max === 0 ? 0 : (max - min) / max;
            saturationSum += sat;
          }

          const avgBrightness = totalBrightness / pixelCount;
          const avgSaturation = saturationSum / pixelCount;
          const darkRatio = darkPixels / pixelCount;
          const lightRatio = lightPixels / pixelCount;

          signals.avgBrightness = Math.round(avgBrightness);
          signals.avgSaturation = (avgSaturation * 100).toFixed(0);
          signals.dominantChannel =
            totalR >= totalG && totalR >= totalB
              ? "red"
              : totalG >= totalR && totalG >= totalB
                ? "green"
                : "blue";

          // Lighting mood
          signals.lightingMood =
            avgBrightness > 180
              ? "bright/high-key"
              : avgBrightness > 120
                ? "balanced"
                : avgBrightness > 70
                  ? "moody/low-key"
                  : "dark/noir";

          // Color mood
          signals.colorMood =
            avgSaturation > 0.6
              ? "vivid/saturated"
              : avgSaturation > 0.3
                ? "natural"
                : avgSaturation > 0.1
                  ? "muted/desaturated"
                  : "monochrome";

          // Contrast estimate
          signals.contrastLevel =
            darkRatio > 0.3 && lightRatio > 0.2
              ? "high contrast"
              : darkRatio > 0.5
                ? "low-key dominant"
                : lightRatio > 0.5
                  ? "high-key dominant"
                  : "balanced contrast";
        }

        bitmap.close();
      } catch (e) {
        console.error("Signal extraction error:", e);
      }
    }

    if (file.type.startsWith("video/")) {
      signals.format = file.name.split(".").pop()?.toLowerCase();
      // Video duration extraction
      try {
        const url = URL.createObjectURL(file);
        const duration = await new Promise<number>((resolve) => {
          const video = document.createElement("video");
          video.preload = "metadata";
          video.onloadedmetadata = () => {
            resolve(video.duration);
            URL.revokeObjectURL(url);
          };
          video.onerror = () => {
            resolve(0);
            URL.revokeObjectURL(url);
          };
          video.src = url;
        });
        signals.durationSeconds = Math.round(duration);
        signals.durationLabel =
          duration > 60
            ? `${Math.floor(duration / 60)}m ${Math.round(duration % 60)}s`
            : `${Math.round(duration)}s`;
      } catch (e) {
        console.error("Video metadata error:", e);
      }
    }

    if (isTextFile(file)) {
      try {
        const text = await file.text();
        const words = text.split(/\s+/).filter(Boolean);
        signals.wordCount = words.length;
        signals.characterCount = text.length;
        signals.paragraphCount = (text.match(/\n\s*\n/g) || []).length + 1;
        signals.hasSections =
          /^#+\s/m.test(text) || /^[A-Z][A-Z\s]{3,}$/m.test(text);
        signals.lineCount = text.split("\n").length;
        // Estimate reading time (average 250 words/min)
        signals.readingTimeMinutes = Math.ceil(words.length / 250);
      } catch (e) {
        console.error("Text signal extraction error:", e);
      }
    }

    return signals;
  };
  // ─── Local content description (no AI) ────────────────────────────
  const buildLocalDescription = (signals: any[]): string => {
    if (!signals || signals.length === 0) return "";

    const sentences: string[] = [];

    // How many files
    const imageCount = signals.filter((s) => s.isImage).length;
    const videoCount = signals.filter((s) => s.isVideo).length;
    const textCount = signals.filter((s) => s.isText).length;
    if (imageCount > 0 && videoCount > 0) {
      sentences.push(
        `The upload contains ${imageCount} image${imageCount > 1 ? "s" : ""} and ${videoCount} video${videoCount > 1 ? "s" : ""}.`,
      );
    } else if (imageCount > 1) {
      sentences.push(`The upload contains ${imageCount} images.`);
    } else if (videoCount > 1) {
      sentences.push(`The upload contains ${videoCount} videos.`);
    } else if (textCount > 1) {
      sentences.push(`The upload contains ${textCount} text documents.`);
    }

    // Use first signal for primary description
    const primary = signals[0];

    if (primary.isImage) {
      // Subject sentence
      const resPart =
        primary.resolutionLabel === "Very High" ||
        primary.resolutionLabel === "High"
          ? "a high-resolution"
          : primary.resolutionLabel === "Good"
            ? "a decent-resolution"
            : "a lower-resolution";
      const orientPart = primary.orientation || "landscape";
      sentences.push(
        `The content appears to be ${resPart} ${orientPart} image at ${primary.width}×${primary.height} pixels.`,
      );

      // Style sentence from lighting + color
      if (primary.lightingMood && primary.colorMood) {
        const lightDesc =
          primary.lightingMood === "bright/high-key"
            ? "bright, well-lit"
            : primary.lightingMood === "balanced"
              ? "evenly lit"
              : primary.lightingMood === "moody/low-key"
                ? "moody with subdued lighting"
                : "dark with noir-like shadows";
        const colorDesc =
          primary.colorMood === "vivid/saturated"
            ? "vivid, saturated colors"
            : primary.colorMood === "natural"
              ? "natural color tones"
              : primary.colorMood === "muted/desaturated"
                ? "muted, desaturated tones"
                : "near-monochrome palette";
        sentences.push(`The visual style is ${lightDesc} with ${colorDesc}.`);
      }

      // Composition sentence
      if (primary.contrastLevel) {
        const contrastDesc =
          primary.contrastLevel === "high contrast"
            ? "strong contrast between light and dark areas"
            : primary.contrastLevel === "low-key dominant"
              ? "predominantly dark tones throughout"
              : primary.contrastLevel === "high-key dominant"
                ? "predominantly bright tones throughout"
                : "a balanced tonal range";
        sentences.push(`The composition shows ${contrastDesc}.`);
      }
    }

    if (primary.isVideo) {
      const sizePart = primary.fileSizeMB ? ` (${primary.fileSizeMB}MB)` : "";
      const durPart = primary.durationLabel
        ? `approximately ${primary.durationLabel} long`
        : "of unknown duration";
      const fmtPart = primary.format ? ` ${primary.format.toUpperCase()}` : "";
      sentences.push(
        `The content is a${fmtPart} video file${sizePart}, ${durPart}.`,
      );
    }

    if (primary.isText) {
      const ext = primary.fileName?.split(".").pop()?.toUpperCase() || "TXT";
      const sizePart = primary.fileSizeMB ? ` (${primary.fileSizeMB}MB)` : "";
      sentences.push(
        `The content is a ${ext} text file${sizePart} with ${primary.wordCount || "unknown"} words.`,
      );
      if (primary.readingTimeMinutes) {
        sentences.push(
          `Estimated reading time: ${primary.readingTimeMinutes} minute${primary.readingTimeMinutes > 1 ? "s" : ""}.`,
        );
      }
      if (primary.hasSections) {
        sentences.push("The document contains section headings.");
      }
    }

    // Multi-file note
    if (signals.length > 1) {
      const sizes = signals
        .filter((s) => s.fileSizeMB)
        .map((s) => parseFloat(s.fileSizeMB));
      if (sizes.length > 1) {
        const totalMB = sizes.reduce((a, b) => a + b, 0).toFixed(1);
        sentences.push(
          `Total upload size is approximately ${totalMB}MB across ${signals.length} files.`,
        );
      }
    }

    return sentences.join(" ");
  };
  // ─── Silent audio unlock (browser requirement) ────────────────────
  const unlockAudio = () => {
    if (audioUnlocked.current) return;
    audioUnlocked.current = true;
    try {
      if (typeof window === "undefined" || !window.speechSynthesis) return;
      // Speak empty string to unlock the audio context
      const silence = new SpeechSynthesisUtterance("");
      silence.volume = 0;
      window.speechSynthesis.speak(silence);
      // Keep-alive: cancel and re-speak silence every 10s to prevent browser timeout
      const keepAlive = setInterval(() => {
        if (typeof window === "undefined" || !window.speechSynthesis) {
          clearInterval(keepAlive);
          return;
        }
        const ping = new SpeechSynthesisUtterance("");
        ping.volume = 0;
        window.speechSynthesis.speak(ping);
      }, 10000);
      // Clean up after 2 minutes (user should have interacted by then)
      setTimeout(() => clearInterval(keepAlive), 120000);
    } catch (e) {
      console.error("Audio unlock failed:", e);
    }
  };
  const speakText = async (
    text: string,
    options?: { onResponse?: () => void },
  ) => {
    if (isMuted) return;
    try {
      // Cancel any current speech/fetch immediately before starting a new one.
      currentTTSAbortRef.current?.abort();
      currentTTSAbortRef.current = null;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      isSpeakingRef.current = false;

      // Use API TTS for all messages to keep the same ElevenLabs voice.
      const abortController = new AbortController();
      currentTTSAbortRef.current = abortController;
      const response = await fetch("/api/decision-layer/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          userId: (await supabase.auth.getUser()).data.user?.id || "anonymous",
        }),
        signal: abortController.signal,
      });
      options?.onResponse?.();

      if (!response.ok) {
        let details: unknown = null;
        try {
          details = await response.json();
        } catch {
          details = await response.text();
        }
        console.error("Decision-layer TTS API failed:", details);
        return;
      }

      const audioBlob = await response.blob();
      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);
      audioRef.current = audio;
      isSpeakingRef.current = true;

      await new Promise<void>((resolve) => {
        const cleanup = () => {
          URL.revokeObjectURL(audioUrl);
          if (audioRef.current === audio) audioRef.current = null;
          if (currentTTSAbortRef.current === abortController) {
            currentTTSAbortRef.current = null;
          }
          isSpeakingRef.current = false;
          resolve();
        };

        audio.onended = cleanup;
        audio.onerror = cleanup;
        audio.onpause = () => {
          // Pause due to manual stop should resolve and allow next request.
          if (audio.currentTime < audio.duration) cleanup();
        };

        audio.play().catch(cleanup);
      });
    } catch (error) {
      options?.onResponse?.();
      if ((error as Error)?.name === "AbortError") return;
      isSpeakingRef.current = false;
      console.error("TTS error:", error);
    }
  };
  // Speak initial greeting once on entry. No repeats.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (pathname !== "/decision-layer") return;
    const shouldTriggerWelcome =
      sessionStorage.getItem(DECISION_LAYER_WELCOME_TRIGGER_KEY) === "1";
    shouldPlayWelcomeFromClickRef.current = shouldTriggerWelcome;
    shouldLaunchTourFromTriggerRef.current = shouldTriggerWelcome;
    sessionStorage.removeItem(DECISION_LAYER_WELCOME_TRIGGER_KEY);
  }, [pathname]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (pathname !== "/decision-layer") return;
    if (!shouldLaunchTourFromTriggerRef.current || showTour || !tourEnabled)
      return;
    // The tour points at the chat and the upload panel: not while the start screen is up.
    if (quickStartOpen) return;
    if (!showButtons || buttons.length === 0 || agentMessages.length === 0) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      shouldLaunchTourFromTriggerRef.current = false;
      setShowTour(true);
    }, 250);

    return () => window.clearTimeout(timeoutId);
  }, [
    agentMessages.length,
    buttons.length,
    pathname,
    showButtons,
    showTour,
    tourEnabled,
    quickStartOpen,
  ]);

  useEffect(() => {
    const shouldSpeakInitialGreeting =
      shouldPlayWelcomeFromClickRef.current &&
      !hasSpokenInitialGreetingRef.current &&
      conversationPhase === "greeting" &&
      showButtons &&
      agentMessages.length > 0 &&
      !isMuted &&
      !isAgentTyping &&
      !quickStartOpen;

    if (!shouldSpeakInitialGreeting) return;

    const firstMessage = agentMessages[0]?.content;
    if (firstMessage !== "__GREETING_3__") return;

    hasSpokenInitialGreetingRef.current = true;
    const greetingNarration =
      "Welcome to the Decision Layer — the part of KAIZORA that thinks with you. Most creators have more content than they know what to do with. The problem isn't talent — it's knowing what's ready, what needs work, and what to charge. That's what I do. I'll analyze your work across creative clarity, technical quality, consistency, audience fit, differentiation, and packaging readiness — then tell you exactly where you stand and what to do next. No fluff. No generic advice. Everything tailored to your goals, your audience, and your blockers. Let's start — what are you stuck on right now?";
    void speakText(greetingNarration);
  }, [agentMessages, conversationPhase, isAgentTyping, isMuted, showButtons, quickStartOpen]);
  const handleDragStart = (e: React.MouseEvent) => {
    e.preventDefault();
    isDragging.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleDragMove = (moveEvent: MouseEvent) => {
      if (!isDragging.current) return;
      const container = document.getElementById("split-container");
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const percentage = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      // Clamp between 30% and 70%
      setLeftWidth(Math.min(70, Math.max(30, percentage)));
    };

    const handleDragEnd = () => {
      isDragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", handleDragMove);
      window.removeEventListener("mouseup", handleDragEnd);
    };

    window.addEventListener("mousemove", handleDragMove);
    window.addEventListener("mouseup", handleDragEnd);
  };
  function toggleMute() {
    setIsMuted((prev) => {
      if (!prev) {
        // Muting — abort fetch + stop audio immediately
        currentTTSAbortRef.current?.abort();
        currentTTSAbortRef.current = null;
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current = null;
        }
        isSpeakingRef.current = false;
        if (typeof window !== "undefined" && window.speechSynthesis) {
          window.speechSynthesis.cancel();
        }
      }
      return !prev;
    });
  }

  // The start screen until the creator starts (or opens the chat); a conversation already under way,
  // an evaluation, files handed over from the Library or a running analysis keep the full view.
  const chatStarted = agentMessages.some((m) => m.role === "user");
  if (quickStartOpen && !chatStarted && !evaluation && !isAnalyzing && uploadedFiles.length === 0 && !incomingAsset) {
    return (
      <>
        <CreditGate />
        <QuickStart onStart={startFromQuickStart} />
      </>
    );
  }

  // Analyzing and the results, in the start screen's look (Charles 2026-11-19: "after evaluation I see
  // the same old rendering. I was hoping we could update this as well"). The step-by-step chat before
  // the analysis keeps its own screen.
  const newLookToast = toast && (
    <div
      role={toast.type === "error" ? "alert" : "status"}
      className={`fixed top-20 right-4 z-50 max-w-md rounded-lg border px-4 py-3 text-xs leading-relaxed backdrop-blur-md ${
        toast.type === "success" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200" : "border-rose-500/40 bg-rose-500/10 text-rose-200"
      }`}
    >
      {toast.message}
    </div>
  );
  if (isAnalyzing && !evaluation) {
    return (
      <>
        <CreditGate />
        {newLookToast}
        <DecisionProgress files={uploadedFiles} elapsedMs={analysisElapsedMs} status={analysisStatusLog[analysisStatusLog.length - 1] ?? null} />
      </>
    );
  }
  if (evaluation) {
    return (
      <>
        <CreditGate />
        {newLookToast}
        <DecisionResults
          evaluation={evaluation}
          files={uploadedFiles}
          thread={evaluationMessageIndex >= 0 ? agentMessages.slice(evaluationMessageIndex) : []}
          buttons={buttons}
          showButtons={showButtons}
          typing={isAgentTyping}
          preparingStudio={isPreparingRemixStudio}
          elapsedMs={analysisElapsedMs}
          muted={isMuted}
          newProgress={startOverActive ? startOverProgress : null}
          onToggleMute={toggleMute}
          onButton={(id) => void handleButtonClick(id)}
          onSend={(text) => void sendToAgent(text)}
          onNew={triggerStartOver}
          onAddFiles={addFilesAgain}
          renderText={formatMessageWithLinks}
        />
      </>
    );
  }
  if (runFailed && !isAnalyzing && uploadedFiles.length > 0) {
    return (
      <>
        <CreditGate />
        {newLookToast}
        <DecisionFailed
          message={error}
          onRetry={() => {
            setShowButtons(false);
            setButtons([]);
            void runEvaluation();
          }}
          onNew={reset}
        />
      </>
    );
  }

  return (
    <>
      <CreditGate />
      <style jsx global>{`
        @keyframes arrowPulse {
          0%,
          100% {
            transform: translateX(0);
          }
          50% {
            transform: translateX(4px);
          }
        }
        @keyframes fadeIn {
          from {
            opacity: 0;
            transform: translateY(-4px) scale(0.95);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        @keyframes glowPulse {
          0%,
          100% {
            box-shadow:
              0 0 4px rgba(239, 68, 68, 0.3),
              0 0 8px rgba(239, 68, 68, 0.1);
            border-color: rgba(239, 68, 68, 0.5);
          }
          50% {
            box-shadow:
              0 0 8px rgba(239, 68, 68, 0.6),
              0 0 16px rgba(239, 68, 68, 0.3);
            border-color: rgba(239, 68, 68, 1);
          }
        }
        @media (max-width: 767px) {
          #split-container {
            flex-direction: column !important;
          }
          #split-container > div[style] {
            width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
          }
          #split-resize-handle {
            display: none !important;
          }
        }
        .driver-popover {
          background: #09090b !important;
          border: 1px solid #27272a !important;
          color: #fff !important;
          border-radius: 0 !important;
        }
        .driver-popover-title {
          color: #ef4444 !important;
          font-size: 13px !important;
        }
        .driver-popover-description {
          color: #a1a1aa !important;
          font-size: 12px !important;
        }
        .driver-popover-next-btn,
        .driver-popover-prev-btn,
        .driver-popover-done-btn {
          background: #dc2626 !important;
          border: none !important;
          border-radius: 0 !important;
          color: #fff !important;
          font-size: 11px !important;
          text-transform: uppercase !important;
          letter-spacing: 0.05em !important;
        }
        .driver-popover-prev-btn {
          background: #27272a !important;
        }
        .driver-popover-arrow-side-left::after,
        .driver-popover-arrow-side-right::after,
        .driver-popover-arrow-side-top::after,
        .driver-popover-arrow-side-bottom::after {
          border-color: #ef4444 transparent transparent transparent !important;
        }
        .driver-popover-arrow {
          border-color: #ef4444 !important;
        }
        .panel-scroll::-webkit-scrollbar {
          width: 6px;
        }
        .panel-scroll::-webkit-scrollbar-track {
          background: transparent;
        }
        .panel-scroll::-webkit-scrollbar-thumb {
          background: #3f3f46;
          border-radius: 3px;
        }
        .panel-scroll::-webkit-scrollbar-thumb:hover {
          background: #52525b;
        }
      `}</style>
      <div className="h-screen overflow-hidden bg-white text-black">
        {toast && (
          <div
            className={`fixed top-4 right-4 z-50 max-w-md flex items-start gap-2 px-4 py-3 border backdrop-blur-md ${
              toast.type === "success"
                ? "bg-green-500/10 border-green-500/50 text-green-400"
                : "bg-red-500/10 border-red-500/50 text-red-300"
            }`}
          >
            {toast.type === "success" ? (
              <CheckCircle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="text-xs leading-relaxed break-words">
              {toast.message}
            </span>
          </div>
        )}
        <div className="fixed inset-0 pointer-events-none">
          <div className="absolute inset-0 bg-linear-to-b from-zinc-950 via-black to-black" />
        </div>
        <div className="relative z-10 w-full px-3 md:px-6 py-2 md:py-4">
          <div
            id="split-container"
            className="flex items-start"
            style={{ gap: 0 }}
          >
            {/* ═══════════════════════════════════════════════════════ */}
            {/* LEFT COLUMN: Agent Conversation */}
            {/* ═══════════════════════════════════════════════════════ */}
            <div
              id="agent-chat-panel"
              className="border border-zinc-800 h-[60vh] md:h-[calc(100vh-140px)] flex flex-col bg-black rounded-2xl"
              style={{ width: `${leftWidth}%`, flexShrink: 0 }}
            >
              {/* Chat Header */}
              <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
                <h3 className="text-sm font-extralight text-white tracking-tight">
                  Your Creative Partner
                  <span className="ml-2 text-xs text-red-500 border border-red-500 px-2 py-0.5 animate-[glowPulse_2s_ease-in-out_infinite]">
                    AI AGENT
                  </span>
                </h3>
                {/* Past evaluations are kept indefinitely — this is the way in. */}
                <Link
                  href="/decision-layer/history"
                  className="text-[11px] uppercase tracking-wider text-zinc-500 hover:text-white border border-zinc-800 hover:border-zinc-600 px-3 py-1.5 flex items-center gap-1.5 shrink-0 rounded-xl"
                >
                  <ClockCounterClockwise className="w-3 h-3" />
                  History
                </Link>
              </div>
              {/* Messages */}
              <div
                data-lenis-prevent
                className="flex-1 overflow-y-auto p-3 md:p-6 space-y-4 panel-scroll"
              >
                {agentMessages.map((msg, i) => {
                  // Results are on their own screen (DecisionResults.tsx), not in this chat.

                  if (
                    msg.content === "__GREETING_1__" ||
                    msg.content === "__GREETING_2__" ||
                    msg.content === "__GREETING_3__"
                  ) {
                    return (
                      <div key={i} className="bg-zinc-900/50 p-6 space-y-4">
                        {msg.content === "__GREETING_1__" && (
                          <>
                            <p className="text-white text-sm leading-relaxed">
                              <Lightning
                                size={14}
                                weight="fill"
                                className="text-red-500 inline mr-1.5 -mt-0.5"
                              />
                              Welcome, I'm your creative partner in KAIZORA.
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              I'll help you decide{" "}
                              <span className="text-red-500 font-medium italic">
                                what deserves more time
                              </span>
                              ,{" "}
                              <span className="text-red-500 font-medium italic">
                                what can monetize
                              </span>
                              , and{" "}
                              <span className="text-red-500 font-medium italic">
                                what is best left as exploration
                              </span>{" "}
                              — without wasting your energy.
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              Before you upload anything, I want to understand
                              your situation so I can guide you properly.
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              I'll look at your content across six dimensions —{" "}
                              <span className="text-white font-medium">
                                creative clarity
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                technical quality
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                consistency
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                audience fit
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                differentiation
                              </span>
                              , and{" "}
                              <span className="text-white font-medium">
                                packaging readiness
                              </span>{" "}
                              — then give you an honest verdict, a coaching
                              roadmap, and pricing guidance.
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              No hype. No pressure. Just a{" "}
                              <span className="text-red-500 font-medium">
                                clear-eyed second opinion
                              </span>{" "}
                              from someone who wants your work to land where it
                              deserves.
                            </p>
                          </>
                        )}
                        {msg.content === "__GREETING_2__" && (
                          <>
                            <p className="text-white text-sm leading-relaxed">
                              <Lightning
                                size={14}
                                weight="fill"
                                className="text-red-500 inline mr-1.5 -mt-0.5"
                              />
                              Hey — glad you're here. I'm the creative layer
                              behind KAIZORA.
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              Think of me as{" "}
                              <span className="text-red-500 font-medium italic">
                                a brutally honest friend
                              </span>{" "}
                              who also happens to understand{" "}
                              <span className="text-red-500 font-medium italic">
                                pricing
                              </span>
                              ,{" "}
                              <span className="text-red-500 font-medium italic">
                                packaging
                              </span>
                              , and{" "}
                              <span className="text-red-500 font-medium italic">
                                what actually sells
                              </span>
                              .
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              I won't tell you everything is great when it
                              isn't. I also won't tear your work apart without
                              showing you{" "}
                              <span className="text-white font-medium">
                                exactly how to improve it
                              </span>
                              .
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              I evaluate across six axes —{" "}
                              <span className="text-white font-medium">
                                clarity
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                quality
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                consistency
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                audience fit
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                uniqueness
                              </span>
                              , and{" "}
                              <span className="text-white font-medium">
                                packaging
                              </span>{" "}
                              — then build you a roadmap with{" "}
                              <span className="text-red-500 font-medium">
                                real pricing
                              </span>{" "}
                              and{" "}
                              <span className="text-red-500 font-medium">
                                next steps
                              </span>
                              .
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              But first, I need to understand{" "}
                              <span className="text-white font-medium">
                                where you're at
                              </span>{" "}
                              and{" "}
                              <span className="text-white font-medium">
                                what's blocking you
                              </span>
                              .
                            </p>
                          </>
                        )}
                        {msg.content === "__GREETING_3__" && (
                          <>
                            <p className="text-white text-sm leading-relaxed">
                              <Lightning
                                size={14}
                                weight="fill"
                                className="text-red-500 inline mr-1.5 -mt-0.5"
                              />
                              Welcome to the Decision Layer — the part of
                              KAIZORA that thinks with you.
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              Most creators have{" "}
                              <span className="text-red-500 font-medium italic">
                                more content than they know what to do with
                              </span>
                              . The problem isn't talent — it's knowing{" "}
                              <span className="text-red-500 font-medium italic">
                                what's ready
                              </span>
                              ,{" "}
                              <span className="text-red-500 font-medium italic">
                                what needs work
                              </span>
                              , and{" "}
                              <span className="text-red-500 font-medium italic">
                                what to charge
                              </span>
                              .
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              That's what I do. I'll analyze your work across{" "}
                              <span className="text-white font-medium">
                                creative clarity
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                technical quality
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                consistency
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                audience fit
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                differentiation
                              </span>
                              , and{" "}
                              <span className="text-white font-medium">
                                packaging readiness
                              </span>{" "}
                              — then tell you{" "}
                              <span className="text-red-500 font-medium">
                                exactly where you stand
                              </span>{" "}
                              and what to do next.
                            </p>
                            <p className="text-zinc-300 text-sm leading-relaxed">
                              No fluff. No generic advice. Everything tailored
                              to{" "}
                              <span className="text-white font-medium">
                                your goals
                              </span>
                              ,{" "}
                              <span className="text-white font-medium">
                                your audience
                              </span>
                              , and{" "}
                              <span className="text-white font-medium">
                                your blockers
                              </span>
                              .
                            </p>
                          </>
                        )}
                        <div className="w-full h-px bg-zinc-800 my-1" />
                        <p className="text-white text-sm leading-relaxed">
                          Let's start — what are you stuck on right now?
                        </p>
                      </div>
                    );
                  }
                  if (msg.content === "__RETURN_GREETING__") {
                    return (
                      <div
                        key={i}
                        className="bg-zinc-900/50 p-4 md:p-8 space-y-5"
                      >
                        <div className="space-y-1">
                          <p className="text-white text-xl md:text-2xl font-light tracking-tight">
                            <Lightning
                              size={16}
                              weight="fill"
                              className="text-red-500 inline mr-1.5 -mt-1"
                            />
                            Welcome back.
                          </p>
                          <p className="text-red-500 text-sm font-medium">
                            Fresh start. Let's make it count.
                          </p>
                        </div>

                        <p className="text-zinc-300 text-base md:text-lg font-light leading-relaxed">
                          Whatever you're working on next — a new piece of
                          content, a product, an idea you've been sitting on —
                          bring it here. I'll help you figure out if it's worth
                          pushing, how to price it, where to sell it, and what's
                          actually holding you back.
                        </p>
                        <p className="text-zinc-500 text-sm font-light">
                          What are you working on today?
                        </p>
                      </div>
                    );
                  }
                  // ─── Regular Messages ───────────────────────────
                  return (
                    <div key={i}>
                      <div
                        className={`${msg.role === "agent" ? "bg-zinc-900/50 text-white" : "bg-zinc-800 text-white ml-12"} p-4 text-sm leading-relaxed whitespace-pre-wrap`}
                      >
                        {msg.role === "agent" && (
                          <Lightning
                            size={14}
                            weight="fill"
                            className="text-red-500 inline mr-1.5 -mt-0.5"
                          />
                        )}
                        {formatMessageWithLinks(msg.content)}
                      </div>
                    </div>
                  );
                })}
                {showInlineInput && (
                  <div className="mt-4 border border-zinc-800 p-3 bg-zinc-900/30 rounded-2xl">
                    <p className="text-zinc-500 text-xs mb-2">
                      Ask your question:
                    </p>
                    <div className="flex gap-2">
                      <input
                        ref={inlineInputRef}
                        type="text"
                        value={inlineInputValue}
                        onChange={(e) => setInlineInputValue(e.target.value)}
                        onKeyDown={(e) =>
                          e.key === "Enter" && sendInlineQuestion()
                        }
                        placeholder="Type your question..."
                        className="flex-1 bg-black border border-zinc-700 text-white text-sm p-2 focus:border-white/20 focus:outline-none placeholder:text-zinc-700 rounded-lg"
                        disabled={isAgentTyping}
                      />
                      <button
                        onClick={sendInlineQuestion}
                        disabled={isAgentTyping || !inlineInputValue.trim()}
                        className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs uppercase tracking-wider disabled:opacity-30 disabled:cursor-not-allowed transition-all rounded-xl"
                      >
                        Ask
                      </button>
                    </div>
                  </div>
                )}
                {showButtons && buttons.length > 0 && !isAgentTyping && (
                  <div
                    id="decision-layer-quick-actions"
                    className="flex flex-wrap gap-2 mt-4"
                  >
                    {buttons.map((btn) => {
                      if (btn.id === "other_option" && showOtherInline) {
                        return (
                          <div
                            key="other-inline"
                            className="w-full border border-zinc-800 p-3 space-y-2 rounded-2xl bg-[#121214]"
                          >
                            <div className="flex items-center justify-between">
                              <p className="text-zinc-500 text-[11px] uppercase tracking-wider">
                                Describe your answer
                              </p>
                              <button
                                onClick={() => {
                                  setShowOtherInline(false);
                                  setInlineInputValue("");
                                }}
                                className="text-zinc-600 hover:text-white text-xs transition-colors"
                              >
                                ✕ Close
                              </button>
                            </div>
                            <div className="flex gap-2">
                              <input
                                autoFocus
                                type="text"
                                value={inlineInputValue}
                                onChange={(e) =>
                                  setInlineInputValue(e.target.value)
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    setShowOtherInline(false);
                                    sendInlineQuestion();
                                  }
                                  if (e.key === "Escape") {
                                    setShowOtherInline(false);
                                    setInlineInputValue("");
                                  }
                                }}
                                placeholder="Type your answer..."
                                className="flex-1 bg-black border border-zinc-700 text-white text-xs p-2 focus:border-white/20 focus:outline-none placeholder:text-zinc-700"
                              />
                              <button
                                onClick={() => {
                                  setShowOtherInline(false);
                                  sendInlineQuestion();
                                }}
                                disabled={!inlineInputValue.trim()}
                                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 cursor-pointer text-white text-xs uppercase tracking-wider disabled:opacity-30 disabled:cursor-not-allowed transition-all rounded-xl"
                              >
                                Answer
                              </button>
                            </div>
                          </div>
                        );
                      }

                      if (btn.id === "start_over") {
                        return (
                          <button
                            key={btn.id}
                            onClick={triggerStartOver}
                            className="relative border border-zinc-800 hover:border-white/20 p-2 text-left transition-all overflow-hidden min-w-[100px] rounded-xl"
                          >
                            {startOverActive && (
                              <span
                                className="absolute inset-0 bg-red-600/20 transition-none"
                                style={{ width: `${startOverProgress}%` }}
                              />
                            )}
                            <p className="relative text-zinc-300 text-xs flex items-center gap-1.5">
                              {startOverActive ? (
                                <>
                                  <span className="text-red-400">✕ Cancel</span>
                                </>
                              ) : (
                                btn.label
                              )}
                              {!startOverActive && btn.description && (
                                <span className="text-zinc-500">
                                  {" "}
                                  — {btn.description}
                                </span>
                              )}
                            </p>
                          </button>
                        );
                      }

                      return (
                        <button
                          key={btn.id}
                          onClick={() => {
                            if (btn.id === "other_option") {
                              const field = !creatorContext.goal
                                ? "goal"
                                : !creatorContext.buyer
                                  ? "buyer"
                                  : !creatorContext.mediaType
                                    ? "mediaType"
                                    : !creatorContext.timeConstraint
                                      ? "timeConstraint"
                                      : !creatorContext.qualityLevel
                                        ? "qualityLevel"
                                        : !creatorContext.blocker
                                          ? "blocker"
                                          : null;
                              setOtherTargetField(field);
                              setShowOtherInline(true);
                              setInlineInputValue("");
                              return;
                            }
                            handleButtonClick(btn.id);
                          }}
                          className="border border-zinc-800 hover:border-white/20 p-2 text-left transition-all"
                        >
                          <p className="text-zinc-300 text-xs flex items-center gap-1">
                            {btn.id === "ask_question" && (
                              <ChatCircle
                                size={12}
                                className="inline shrink-0"
                              />
                            )}
                            {btn.id === "other_option" ? (
                              <>
                                <span className="inline-block animate-[arrowPulse_1s_ease-in-out_infinite]">
                                  →
                                </span>{" "}
                                Custom
                              </>
                            ) : (
                              btn.label
                            )}
                            {btn.description && (
                              <span className="text-zinc-500">
                                {" "}
                                — {btn.description}
                              </span>
                            )}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
                {/* Permanent Start Over button */}
                {!isAgentTyping && (
                  <div className="mt-3">
                    <button
                      onClick={triggerStartOver}
                      className="relative border border-zinc-800 hover:border-white/20 p-2 text-left transition-all overflow-hidden min-w-[100px] rounded-xl"
                    >
                      {startOverActive && (
                        <span
                          className="absolute inset-0 bg-red-600/20 transition-none"
                          style={{ width: `${startOverProgress}%` }}
                        />
                      )}
                      <p className="relative text-zinc-300 text-xs flex items-center gap-1.5">
                        {startOverActive ? (
                          <span className="text-red-400">✕ Cancel</span>
                        ) : (
                          <>
                            Start Over{" "}
                            <span className="text-zinc-500">— New content</span>
                          </>
                        )}
                      </p>
                    </button>
                  </div>
                )}
                {isPreparingRemixStudio && <RemixStudioActionSkeleton />}
                {isAnalyzing && (
                  <div className="bg-zinc-900/50 p-4 space-y-3">
                    <div className="flex items-start gap-2">
                      <Lightning
                        size={14}
                        weight="fill"
                        className="text-red-500 mt-0.5 shrink-0"
                      />
                      <p className="text-white text-sm">
                        Cross-referencing your goals with what I see in your
                        content...
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pl-5">
                      <CircleNotch
                        size={12}
                        className="text-zinc-500 animate-spin"
                      />
                      <span className="text-zinc-500 text-xs">
                        Thinking... {formatAnalysisDuration(analysisElapsedMs)}
                      </span>
                    </div>
                  </div>
                )}
                {isAgentTyping && !isAnalyzing && <AgentMessageSkeleton />}

                <div ref={messagesEndRef} />
              </div>
              {/* Input - sticky at bottom */}
              <div className="p-4 border-t border-zinc-800 sticky bottom-0 bg-black z-10">
                <InsufficientCreditsBadge
                  actionKey={fileMode ? `decision_layer_${fileMode}` : null}
                  className="mb-2 w-full justify-center"
                />
                <div id="decision-layer-composer" className="flex gap-2">
                  <input
                    ref={inputRef}
                    type="text"
                    value={userMessage}
                    onChange={(e) => setUserMessage(e.target.value)}
                    onFocus={() =>
                      scrollDecisionLayerToBottom("composer-focus", "smooth")
                    }
                    onKeyDown={(e) =>
                      e.key === "Enter" && sendToAgent(userMessage)
                    }
                    placeholder={animatedPlaceholder}
                    className="flex-1 bg-zinc-900 border border-zinc-800 text-white text-sm p-3 focus:border-white/20 focus:outline-none placeholder:text-zinc-700 rounded-lg"
                    disabled={isAgentTyping}
                  />
                  <button
                    onClick={() => sendToAgent(userMessage)}
                    disabled={
                      isAgentTyping ||
                      !userMessage.trim() ||
                      creditsInsufficient
                    }
                    className="px-6 py-3 bg-rose-600 hover:bg-rose-500 text-white text-xs uppercase tracking-wider disabled:opacity-30 disabled:cursor-not-allowed transition-all rounded-xl"
                  >
                    Send
                  </button>
                </div>
              </div>
            </div>
            {/* ═══ Resize Handle ═══ */}
            <div
              id="split-resize-handle"
              onMouseDown={handleDragStart}
              className="h-[calc(100vh-140px)] w-3 flex items-center justify-center cursor-col-resize group hover:bg-zinc-800/30 transition-colors shrink-0"
            >
              <div className="w-4 h-8 rounded-full bg-zinc-800 transition-colors flex items-center justify-center">
                <div className="flex flex-col gap-0.5">
                  <div className="w-0.5 h-0.5 rounded-full bg-zinc-600" />
                  <div className="w-0.5 h-0.5 rounded-full bg-zinc-600" />
                  <div className="w-0.5 h-0.5 rounded-full bg-zinc-600" />
                </div>
              </div>
            </div>
            {/* ═══════════════════════════════════════════════════════ */}
            {/* RIGHT COLUMN: Context Panel */}
            {/* ═══════════════════════════════════════════════════════ */}
            <div
              data-lenis-prevent
              className="space-y-4 md:h-[calc(100vh-140px)] overflow-y-auto panel-scroll"
              style={{ width: `${100 - leftWidth}%`, flexShrink: 0 }}
            >
              {/* ─── Progress Bar + Mute (right panel only) ─────── */}
              <div id="progress-bar" className="flex items-center gap-3">
                <span
                  key={conversationPhase + contextStep}
                  className={`text-xs whitespace-nowrap px-2.5 py-1 rounded-full font-medium transition-all duration-500 animate-[fadeIn_0.3s_ease-out] ${
                    conversationPhase === "greeting"
                      ? "bg-zinc-800 text-zinc-400"
                      : conversationPhase === "pain-diagnosis"
                        ? "bg-red-500/10 text-red-400 border border-red-500/20"
                        : conversationPhase === "intent-summary"
                          ? "bg-blue-500/10 text-blue-400 border border-blue-500/20"
                          : conversationPhase === "awaiting-upload"
                            ? "bg-yellow-500/10 text-yellow-400 border border-yellow-500/20"
                            : conversationPhase === "extracting-media"
                              ? "bg-purple-500/10 text-purple-400 border border-purple-500/20 animate-pulse"
                              : conversationPhase === "decision-evaluation"
                                ? "bg-orange-500/10 text-orange-400 border border-orange-500/20 animate-pulse"
                                : conversationPhase === "decision-options" ||
                                    conversationPhase === "companion"
                                  ? "bg-green-500/10 text-green-400 border border-green-500/20"
                                  : "bg-zinc-800 text-zinc-400"
                  }`}
                >
                  {conversationPhase === "greeting"
                    ? "Greeting"
                    : conversationPhase === "pain-diagnosis"
                      ? contextStep === 0
                        ? "Questions"
                        : `Q ${contextStep} / 6 — ${["Goal", "Buyer", "Media", "Time", "Quality", "Blocker"][contextStep - 1]}`
                      : conversationPhase === "intent-summary"
                        ? "Summary"
                        : conversationPhase === "awaiting-upload"
                          ? "Upload"
                          : conversationPhase === "extracting-media"
                            ? "Extracting..."
                            : conversationPhase === "decision-evaluation"
                              ? "Evaluating..."
                              : conversationPhase === "decision-options" ||
                                  conversationPhase === "companion"
                                ? "✓ Results"
                                : ""}
                </span>
                <div className="flex-1 h-1 bg-zinc-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-red-500 rounded-full transition-all duration-500 ease-out"
                    style={{
                      width: `${Math.min((stepProgress / 20) * 100, 100)}%`,
                    }}
                  />
                </div>
                <span className="text-zinc-600 text-[11px] whitespace-nowrap">
                  {Math.min(Math.round((stepProgress / 20) * 100), 100)}%
                </span>
                {isAnalyzing && (
                  <span className="text-[11px] whitespace-nowrap px-2 py-1 border border-orange-500/30 bg-orange-500/10 text-orange-300">
                    {formatAnalysisDuration(analysisElapsedMs)}
                  </span>
                )}
                {!isAnalyzing && evaluation && analysisElapsedMs > 0 && (
                  <span className="text-[11px] whitespace-nowrap px-2 py-1 border border-green-500/30 bg-green-500/10 text-green-300">
                    Total time {formatAnalysisDuration(analysisElapsedMs)}
                  </span>
                )}
                <button
                  onClick={toggleMute}
                  className="text-zinc-500 hover:text-white transition-all text-sm ml-1"
                  title={isMuted ? "Unmute" : "Mute"}
                >
                  {isMuted ? "🔇" : "🔊"}
                </button>
                <button
                  onClick={() => {
                    setTourEnabled((prev) => {
                      const next = !prev;
                      localStorage.setItem(
                        "kz_decision_layer_tour_disabled",
                        next ? "0" : "1",
                      );
                      if (next) {
                        setShowTour(true);
                      } else {
                        setShowTour(false);
                      }
                      return next;
                    });
                  }}
                  className="text-zinc-500 hover:text-white transition-all text-sm ml-1"
                  title={tourEnabled ? "Disable tour" : "Enable tour"}
                >
                  {tourEnabled ? "🧭" : "🚫"}
                </button>
              </div>
              {/* {analysisStatusLog.length > 0 && (
                  <div className="border border-zinc-800 bg-black/40 p-3 rounded-2xl">
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <p className="text-[11px] uppercase tracking-wider text-zinc-500">
                        Analysis Log
                      </p>
                      <span className="text-[11px] text-zinc-600">
                        {isAnalyzing
                          ? "Latest analysis activity"
                          : "Last analysis activity"}
                      </span>
                    </div>
                    <div className="space-y-1">
                      {analysisStatusLog.map((entry, index) => (
                        <p
                          key={`${entry}-${index}`}
                          className="text-[11px] text-zinc-400 leading-relaxed"
                        >
                          {entry}
                        </p>
                      ))}
                    </div>
                  </div>
                )} */}
              {!evaluation && agentMessages.length <= 1 && (
                <div
                  id="decision-layer-analysis-preview"
                  className="border border-zinc-800 bg-black p-6 rounded-2xl"
                >
                  <div className="flex items-center gap-2 mb-4">
                    <Sparkle size={16} className="text-red-600" />
                    <h3 className="text-sm font-medium text-white">
                      What I'll Do Once You Upload
                    </h3>
                  </div>
                  <p className="text-xs text-zinc-600 mb-4">
                    Files are not needed yet
                  </p>
                  <div className="space-y-4">
                    {[
                      {
                        n: 1,
                        title: "Creative Clarity",
                        desc: "is the idea legible, do we understand what it is",
                      },
                      {
                        n: 2,
                        title: "Technical Quality",
                        desc: "resolution, motion quality, artifacts, audio clarity",
                      },
                      {
                        n: 3,
                        title: "Consistency Control",
                        desc: "character continuity, style drift, brand text stability",
                      },
                      {
                        n: 4,
                        title: "Audience Fit",
                        desc: "who would pay, who is it for, why they care",
                      },
                      {
                        n: 5,
                        title: "Differentiation",
                        desc: "what makes it not generic",
                      },
                      {
                        n: 6,
                        title: "Packaging Readiness",
                        desc: "how easy it is to turn into a product or deliverable",
                      },
                    ].map((item) => (
                      <div key={item.n} className="flex items-start gap-3">
                        <span className="text-red-500 text-sm font-medium">
                          {item.n}
                        </span>
                        <div>
                          <p className="text-white text-sm mb-1">
                            {item.title}
                          </p>
                          <p className="text-zinc-600 text-xs leading-relaxed">
                            {item.desc}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-6 p-4 bg-zinc-900/50 border-l-2 border-zinc-800">
                    <p className="text-zinc-500 text-xs leading-relaxed italic">
                      The agent will ask you to upload when ready. Answer a few
                      questions first so I can give you the most relevant
                      evaluation.
                    </p>
                  </div>
                </div>
              )}
              {/* ─── Upload Area ────────────────────────────────── */}
              {error && !evaluation && (
                <div className="border border-white/[0.08] bg-red-950/20 p-3 rounded-2xl">
                  <p className="text-red-300 text-xs leading-relaxed">
                    {error}
                  </p>
                  {analysisApiInfo && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <>
                        <span className="text-[11px] uppercase tracking-wider text-red-200 border border-red-500/30 px-2 py-1">
                          API {analysisApiInfo.provider}
                        </span>
                        {analysisApiInfo.models.length > 0 && (
                          <span className="text-[11px] text-red-100/80 border border-red-500/20 px-2 py-1">
                            {analysisApiInfo.models.join(" + ")}
                          </span>
                        )}
                        {analysisApiInfo.keys.map((key) => (
                          <span
                            key={key.label}
                            className="text-[11px] text-red-100/80 border border-red-500/20 px-2 py-1"
                          >
                            {key.label}: {key.masked}
                          </span>
                        ))}
                      </>
                      {analysisElapsedMs > 0 && (
                        <span className="text-[11px] text-red-100/80 border border-red-500/20 px-2 py-1">
                          Eval time {formatAnalysisDuration(analysisElapsedMs)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
              {uploadedFiles.length === 0 && !evaluation && showUploadArea && (
                <div className="border border-zinc-800 p-5 rounded-2xl bg-[#121214]">
                  <h3 className="text-xs font-medium text-white mb-3 uppercase tracking-wider">
                    Upload Content
                  </h3>
                  <div className="mb-4 border border-zinc-800 bg-zinc-950/40 p-3 rounded-2xl">
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <p className="text-[11px] uppercase tracking-wider text-zinc-500">
                        Analysis Mode
                      </p>
                      <span className="text-[11px] text-zinc-600">
                        Choose speed vs depth before running evaluation
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setAnalysisMode("fast")}
                        className={`border p-3 text-left transition-all ${
                          analysisMode === "fast"
                            ? "border-red-500 bg-red-950/20"
                            : "border-zinc-800 hover:border-white/20"
                        }`}
                      >
                        <p className="text-white text-sm">Fast</p>
                        <p className="text-zinc-500 text-[11px] mt-1">
                          Recommended when you want results quickly. Uses a shorter image pipeline and aims for sub-1-minute feedback.
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setAnalysisMode("full")}
                        className={`border p-3 text-left transition-all ${
                          analysisMode === "full"
                            ? "border-red-500 bg-red-950/20"
                            : "border-zinc-800 hover:border-white/20"
                        }`}
                      >
                        <p className="text-white text-sm">Full</p>
                        <p className="text-zinc-500 text-[11px] mt-1">
                          Deepest evaluation with the current full workflow. Better for detailed coaching, but noticeably slower.
                        </p>
                      </button>
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
                      Pointer: pick <span className="text-zinc-300">Fast</span> when you need a quick decision and next actions. Pick <span className="text-zinc-300">Full</span> when you want the most detailed breakdown. Fast mode is optimized most aggressively for image analysis.
                    </p>
                  </div>
                  {incomingAsset && !injectedIncomingRef.current && (
                    <div className="mb-3 border border-white/[0.08] bg-[#121214] p-3 flex items-start gap-2 rounded-2xl">
                      <Sparkle
                        size={14}
                        weight="fill"
                        className="text-red-400 mt-0.5 shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-red-200 text-[11px] leading-relaxed">
                          <span className="text-white/90">
                            "{incomingAsset.title}"
                          </span>{" "}
                          is ready from your marketplace asset.
                          {incomingAsset.suggestedMode ? (
                            <>
                              {" "}
                              Pick{" "}
                              <span className="text-white/90 capitalize">
                                {incomingAsset.suggestedMode}
                              </span>{" "}
                              below to load it.
                            </>
                          ) : (
                            " Pick a content type below to load it."
                          )}
                        </p>
                      </div>
                    </div>
                  )}
                  {!fileMode && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 md:gap-3 mb-4">
                      <button
                        onClick={() => setFileMode("image")}
                        className="border border-zinc-800 hover:border-white/20 p-4 text-left transition-all rounded-xl"
                      >
                        <p className="text-white text-sm mb-1">Image</p>
                        <p className="text-zinc-600 text-xs">
                          jpg, png, webp • 25MB max
                        </p>
                      </button>
                      <button
                        onClick={() => setFileMode("video")}
                        className="border border-zinc-800 hover:border-white/20 p-4 text-left transition-all rounded-xl"
                      >
                        <p className="text-white text-sm mb-1">Video</p>
                        <p className="text-zinc-600 text-xs">
                          mp4, mov, webm • 200MB, 120s max
                        </p>
                      </button>
                      <button
                        onClick={() => setFileMode("audio")}
                        className="border border-zinc-800 hover:border-white/20 p-4 text-left transition-all rounded-xl"
                      >
                        <p className="text-white text-sm mb-1">Audio</p>
                        <p className="text-zinc-600 text-xs">
                          mp3, wav, flac, m4a • 50MB max
                        </p>
                      </button>
                      <button
                        onClick={() => setFileMode("text")}
                        className="border border-zinc-800 hover:border-white/20 p-4 text-left transition-all rounded-xl"
                      >
                        <p className="text-white text-sm mb-1">Text</p>
                        <p className="text-zinc-600 text-xs">
                          txt, md, csv, json • 10MB max
                        </p>
                      </button>
                    </div>
                  )}
                  {fileMode && (
                    <label
                      className="block cursor-pointer group"
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const dt = e.dataTransfer;
                        if (dt?.files?.length) {
                          const dropEvent = {
                            target: { files: dt.files },
                          };
                          void handleFileUpload(dropEvent);
                        }
                      }}
                    >
                      <input
                        type="file"
                        multiple
                        accept={
                          fileMode === "video"
                            ? "video/*,.pdf,application/pdf"
                            : fileMode === "audio"
                              ? "audio/*,.pdf,application/pdf"
                              : fileMode === "text"
                                ? ".txt,.md,.markdown,.csv,.json,.html,.rtf,.log,.pdf,application/pdf,text/plain,text/markdown,text/csv,text/html,application/json"
                                : "image/*,.pdf,application/pdf"
                        }
                        onChange={handleFileUpload}
                        className="hidden"
                      />
                      <div className="border border-dashed border-zinc-800 hover:border-white/20 p-6 transition-all flex flex-col items-center justify-center gap-2 group-hover:bg-zinc-900/30 rounded-2xl bg-[#121214]">
                        {fileMode === "video" ? (
                          <VideoCamera
                            size={20}
                            weight="thin"
                            className="text-zinc-700 group-hover:text-red-500"
                          />
                        ) : (
                          <UploadSimple
                            size={20}
                            weight="thin"
                            className="text-zinc-700 group-hover:text-red-500"
                          />
                        )}
                        <p className="text-zinc-600 text-xs">
                          Click or drag{" "}
                          {fileMode === "audio"
                            ? "audio files"
                            : fileMode === "text"
                              ? "text files"
                              : `${fileMode} files`}
                        </p>
                        <p className="text-zinc-700 text-[11px] text-center">
                          1 primary (
                          {fileMode === "video"
                            ? "200MB, 120s max"
                            : fileMode === "audio"
                              ? "100MB max"
                              : fileMode === "text"
                                ? "10MB max"
                                : "25MB max"}
                          ) + up to 3 supporting assets (PDF up to 25MB)
                        </p>
                      </div>
                    </label>
                  )}
                </div>
              )}
              {/* ─── Uploaded Files ─────────────────────────────── */}
              {uploadedFiles.length > 0 && (
                <div className="border border-zinc-800 p-5 rounded-2xl bg-[#121214]">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-medium text-white uppercase tracking-wider">
                      Uploaded Files
                    </h3>
                    <span className="text-xs text-zinc-600">
                      {uploadedFiles.length}/{UPLOAD_LIMITS.maxTotalAssets}
                    </span>
                  </div>
                  <div className="mb-3 border border-zinc-800 bg-zinc-950/40 p-3 rounded-2xl">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-[11px] uppercase tracking-wider text-zinc-500">
                          Selected Analysis
                        </p>
                        <p className="text-zinc-400 text-[11px] mt-1">
                          {analysisMode === "fast"
                            ? "Fast mode reduces image-analysis time with a shorter pipeline."
                            : "Full mode keeps the complete current pipeline for maximum depth."}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setAnalysisMode("fast")}
                          className={`px-3 py-2 text-[11px] uppercase tracking-wider border transition-all ${
                            analysisMode === "fast"
                              ? "border-red-500 text-white bg-red-950/20"
                              : "border-zinc-800 text-zinc-500 hover:border-white/20"
                          }`}
                        >
                          Fast
                        </button>
                        <button
                          type="button"
                          onClick={() => setAnalysisMode("full")}
                          className={`px-3 py-2 text-[11px] uppercase tracking-wider border transition-all ${
                            analysisMode === "full"
                              ? "border-red-500 text-white bg-red-950/20"
                              : "border-zinc-800 text-zinc-500 hover:border-white/20"
                          }`}
                        >
                          Full
                        </button>
                      </div>
                    </div>
                  </div>
                  <div
                    className={`grid gap-2 ${fileMode === "video" ? "grid-cols-2" : fileMode === "audio" ? "grid-cols-1" : "grid-cols-3"}`}
                  >
                    {uploadedFiles.map((item, index) => (
                      <div
                        key={index}
                        className={`relative group ${
                          item.type === "video"
                            ? "aspect-video"
                            : item.type === "audio" || item.type === "pdf"
                              ? ""
                              : "aspect-square"
                        }`}
                      >
                        {item.type === "audio" ? (
                          <div className="border border-zinc-800 p-3 flex items-center gap-3 rounded-2xl bg-[#121214]">
                            <span className="text-red-500 text-lg">🔊</span>
                            <div className="flex-1 min-w-0">
                              <p className="text-zinc-300 text-xs truncate">
                                {item.file.name}
                              </p>
                              <p className="text-zinc-600 text-[11px]">
                                {(item.file.size / 1024 / 1024).toFixed(2)} MB
                              </p>
                              <audio
                                src={item.preview || ""}
                                controls
                                className="w-full mt-2 h-8"
                                style={{
                                  filter: "invert(1) hue-rotate(180deg)",
                                }}
                              />
                            </div>
                            <button
                              onClick={() => removeFile(index)}
                              className="w-4 h-4 bg-red-600 flex items-center justify-center shrink-0"
                            >
                              <X size={8} weight="bold" />
                            </button>
                          </div>
                        ) : item.type === "video" ? (
                          <video
                            src={item.preview || ""}
                            className="media-preview-video border border-zinc-800"
                            controls
                          />
                        ) : item.type === "image" && item.preview ? (
                          <img
                            src={item.preview}
                            alt={`Upload ${index + 1}`}
                            className="w-full h-full object-cover border border-zinc-800"
                          />
                        ) : (
                          <div className="w-full bg-zinc-900 border border-zinc-800 p-4 flex flex-col gap-2 rounded-2xl">
                            <div className="flex items-center gap-2">
                              {item.type === "pdf" ? (
                                <span className="text-red-500 text-base shrink-0">
                                  📄
                                </span>
                              ) : (
                                <ImageIcon
                                  size={16}
                                  className="text-zinc-500 shrink-0"
                                />
                              )}
                              <p className="text-zinc-200 text-sm font-medium truncate">
                                {item.file.name}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] uppercase tracking-wider text-zinc-600 font-medium">
                                {item.type === "pdf" ? "PDF" : "TEXT"}
                              </span>
                              <span className="text-zinc-700 text-[11px]">
                                ·
                              </span>
                              <span className="text-zinc-600 text-[11px]">
                                {(item.file.size / 1024).toFixed(0)} KB
                              </span>
                            </div>
                          </div>
                        )}
                        <button
                          onClick={() => removeFile(index)}
                          className="absolute -top-1 -right-1 w-4 h-4 bg-red-600 flex items-center justify-center opacity-0 group-hover:opacity-100"
                        >
                          <X size={8} weight="bold" />
                        </button>
                      </div>
                    ))}
                  </div>
                  {isAnalyzing && (
                    <div className="mt-3 flex items-center gap-2 text-xs text-zinc-500">
                      <CircleNotch size={12} className="animate-spin" />
                      <span>
                        {fileMode === "video"
                          ? "Extracting frames and analyzing..."
                          : fileMode === "audio"
                            ? "Listening to audio with AI models..."
                            : "Analyzing..."}{" "}
                        {formatAnalysisDuration(analysisElapsedMs)}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* ─── Client Signals (pre-evaluation) ────────── */}
              {clientSignals.length > 0 && !evaluation && (
                <div className="border border-zinc-800 p-4 rounded-2xl bg-[#121214]">
                  <p className="text-xs text-zinc-600 uppercase tracking-wider mb-3">
                    What I See (Pre-Analysis)
                  </p>
                  {clientSignals.map((s, i) => (
                    <div key={i} className="mb-3 last:mb-0">
                      <p className="text-zinc-400 text-xs font-medium mb-1 truncate">
                        {s.fileName}
                      </p>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                        {s.width && (
                          <p className="text-zinc-600 text-[11px]">
                            Size:{" "}
                            <span className="text-zinc-400">
                              {s.width}×{s.height}
                            </span>
                          </p>
                        )}
                        {s.resolutionLabel && (
                          <p className="text-zinc-600 text-[11px]">
                            Quality:{" "}
                            <span
                              className={`${
                                s.resolutionLabel === "Very High" ||
                                s.resolutionLabel === "High"
                                  ? "text-green-400"
                                  : s.resolutionLabel === "Good"
                                    ? "text-yellow-400"
                                    : "text-red-400"
                              }`}
                            >
                              {s.resolutionLabel}
                            </span>
                          </p>
                        )}
                        {s.megapixels && (
                          <p className="text-zinc-600 text-[11px]">
                            Megapixels:{" "}
                            <span className="text-zinc-400">
                              {s.megapixels}MP
                            </span>
                          </p>
                        )}
                        {s.orientation && (
                          <p className="text-zinc-600 text-[11px]">
                            Orientation:{" "}
                            <span className="text-zinc-400">
                              {s.orientation}
                            </span>
                          </p>
                        )}
                        {s.lightingMood && (
                          <p className="text-zinc-600 text-[11px]">
                            Lighting:{" "}
                            <span className="text-zinc-400">
                              {s.lightingMood}
                            </span>
                          </p>
                        )}
                        {s.colorMood && (
                          <p className="text-zinc-600 text-[11px]">
                            Color:{" "}
                            <span className="text-zinc-400">{s.colorMood}</span>
                          </p>
                        )}
                        {s.contrastLevel && (
                          <p className="text-zinc-600 text-[11px]">
                            Contrast:{" "}
                            <span className="text-zinc-400">
                              {s.contrastLevel}
                            </span>
                          </p>
                        )}
                        {s.fileSizeMB && (
                          <p className="text-zinc-600 text-[11px]">
                            File:{" "}
                            <span className="text-zinc-400">
                              {s.fileSizeMB}MB
                            </span>
                          </p>
                        )}
                        {s.durationLabel && (
                          <p className="text-zinc-600 text-[11px]">
                            Duration:{" "}
                            <span className="text-zinc-400">
                              {s.durationLabel}
                            </span>
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export default function DecisionLayerFlow() {
  return (
    <Suspense fallback={<div className="min-h-screen" />}>
      <DecisionLayerFlowContent />
    </Suspense>
  );
}
