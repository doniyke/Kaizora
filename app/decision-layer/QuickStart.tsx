"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUp, Check, FileText, Film, History, Image as ImageIcon, Loader2, Mic, MicOff, Music, Plus, Sparkles, X } from "lucide-react";
import StudioBackdrop from "@/app/remix/studio/[projectId]/StudioBackdrop";
import { useActionCost, useCreditBalance } from "@/app/hooks/useCreditStatus";
import { useDictation, withSpoken } from "@/app/hooks/useDictation";
import { historyFetch, DECISION_LABELS, formatEntryDate } from "@/app/components/decision-layer/historyClient";
import { validateImageFile } from "@/lib/imageValidation";
import {
  INTAKE_ROWS,
  fileKind,
  inferFileMode,
  missingForAnalysis,
  optionLabel,
  orderForEvaluation,
  type CreatorContext,
  type FileMode,
  type IntakeField,
} from "@/lib/decisionLayerIntakeRules";

const MB = 1024 * 1024;
const LIMITS = { image: 25 * MB, video: 200 * MB, audio: 100 * MB, text: 10 * MB, pdf: 25 * MB, videoSeconds: 120, files: 4 };

export type QuickStartInput = {
  files: File[];
  mode: FileMode;
  context: CreatorContext;
  words: string;
  analysisMode: "fast" | "full";
};

type Recent = { id: string; content_name: string; headline: string | null; decision: string | null; readiness_score: number | null; media_type: string; created_at: string };

const STEPS = [
  { title: "Reads your files", text: "Frames, sound, words" },
  { title: "Finds the blockers", text: "What stops it selling" },
  { title: "Scores readiness", text: "Against your goal and bar" },
  { title: "Plans the fix", text: "Straight into the Remix Studio" },
];

function videoSeconds(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      resolve(v.duration || 0);
      URL.revokeObjectURL(url);
    };
    v.onerror = () => {
      resolve(0);
      URL.revokeObjectURL(url);
    };
    v.src = url;
  });
}

/** A file the evaluation can take, or why not. */
async function fileProblem(file: File): Promise<string | null> {
  const kind = fileKind(file);
  if (!kind) return `${file.name}: images, video, audio, text or PDF only.`;
  if (file.size > LIMITS[kind]) return `${file.name}: over the ${Math.round(LIMITS[kind] / MB)} MB limit.`;
  if (kind === "video") {
    const s = await videoSeconds(file);
    if (s > LIMITS.videoSeconds) return `${file.name}: videos up to ${LIMITS.videoSeconds} s.`;
  }
  if (kind === "image") {
    try {
      await validateImageFile(file);
    } catch (error) {
      return `${file.name}: ${error instanceof Error ? error.message : "this picture can't be read."}`;
    }
  }
  return null;
}

const KIND_ICON = { video: Film, audio: Music, image: ImageIcon, text: FileText, pdf: FileText } as const;

/**
 * The Decision Layer's start, on one screen like the Remix Studio: the content, what the creator is
 * after and what's in the way, in one go. Words typed in the box are read by the agent into the same
 * chips (shown, so the creator sees what it understood and can change it). Analyze hands everything
 * to the same analysis the step-by-step chat ran. Talking it through is the mic, as in the Remix
 * Studio (Charles 2026-11-19: the "talk it through" link back to the old chat page is gone).
 */
export default function QuickStart({ onStart, busy = false }: { onStart: (input: QuickStartInput) => void; busy?: boolean }) {
  const [files, setFiles] = useState<Array<{ file: File; preview: string | null }>>([]);
  const [words, setWords] = useState("");
  // What was in the box when the mic opened: what is said is added after it.
  const [beforeSpeech, setBeforeSpeech] = useState("");
  const dictation = useDictation((spoken) => setWords(withSpoken(beforeSpeech, spoken).slice(0, 3000)));
  const [context, setContext] = useState<CreatorContext>({});
  // Chips the creator set by hand: the agent never overrides them.
  const touched = useRef(new Set<IntakeField>());
  const [agentRead, setAgentRead] = useState<IntakeField[]>([]);
  const [reading, setReading] = useState(false);
  const [analysisMode, setAnalysisMode] = useState<"fast" | "full">("fast");
  const [problem, setProblem] = useState<string | null>(null);
  const [nudgeGoal, setNudgeGoal] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [recent, setRecent] = useState<Recent[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const lastRead = useRef("");

  const mode = inferFileMode(files.map((f) => f.file));
  const cost = useActionCost(mode ? `decision_layer_${mode}` : null);
  const balance = useCreditBalance();
  const short = balance !== null && cost !== null && cost > 0 && balance < cost;

  // Past decisions, so the creator can pick up where they left off.
  useEffect(() => {
    historyFetch<{ entries: Recent[] }>("/api/decision-layer/history?limit=3")
      .then((r) => setRecent(r.entries ?? []))
      .catch(() => setRecent([]));
  }, []);

  // Previews are freed when the screen goes.
  const filesRef = useRef(files);
  useEffect(() => {
    filesRef.current = files;
  }, [files]);
  useEffect(() => () => filesRef.current.forEach((f) => f.preview && URL.revokeObjectURL(f.preview)), []);

  async function addFiles(list: FileList | File[]) {
    const incoming = Array.from(list);
    const room = LIMITS.files - files.length;
    const ok: Array<{ file: File; preview: string | null }> = [];
    let first: string | null = incoming.length > room ? `Up to ${LIMITS.files} files: the main piece and up to 3 supporting ones.` : null;
    for (const file of incoming.slice(0, Math.max(0, room))) {
      const why = await fileProblem(file);
      if (why) {
        first ??= why;
        continue;
      }
      const kind = fileKind(file);
      ok.push({ file, preview: kind === "image" || kind === "video" ? URL.createObjectURL(file) : null });
    }
    setProblem(first);
    if (ok.length) setFiles((prev) => [...prev, ...ok]);
  }

  function removeFile(i: number) {
    setFiles((prev) => {
      const gone = prev[i];
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return prev.filter((_, j) => j !== i);
    });
  }

  function choose(field: IntakeField, id: string) {
    touched.current.add(field);
    setAgentRead((r) => r.filter((f) => f !== field));
    setContext((c) => ({ ...c, [field]: c[field] === id ? undefined : id }));
    if (field === "goal") setNudgeGoal(false);
  }

  /** The agent reads the words into the chips the creator hasn't set. Returns the context to use. */
  async function readWords(): Promise<CreatorContext> {
    const text = words.trim();
    if (text.length < 8 || text === lastRead.current) return context;
    lastRead.current = text;
    setReading(true);
    try {
      const res = await historyFetch<{ context?: CreatorContext & { intent?: string } }>("/api/decision-layer/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ words: text }),
      });
      const found = res.context ?? {};
      const filled: IntakeField[] = [];
      const next = { ...context };
      for (const row of INTAKE_ROWS) {
        const value = found[row.field];
        if (value && !touched.current.has(row.field) && next[row.field] !== value) {
          next[row.field] = value;
          filled.push(row.field);
        }
      }
      setContext(next);
      if (filled.length) setAgentRead(filled);
      if (next.goal) setNudgeGoal(false);
      return next;
    } catch {
      return context;
    } finally {
      setReading(false);
    }
  }

  // The agent reads as the creator pauses typing, so the chips fill in while they think.
  useEffect(() => {
    if (words.trim().length < 8) return;
    const t = window.setTimeout(() => void readWords(), 1100);
    return () => window.clearTimeout(t);
    // readWords reads the latest state when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words]);

  async function analyze() {
    if (busy || reading) return;
    if (!files.length || !mode) {
      setProblem("Add the content you want a decision on first.");
      return;
    }
    const ctx = await readWords();
    if (missingForAnalysis(ctx).length) {
      setNudgeGoal(true);
      setProblem("Pick your goal (or say it in the box) so the agent knows what to judge it against.");
      return;
    }
    const { kept, skipped } = orderForEvaluation(files.map((f) => f.file), mode);
    if (skipped.length) setProblem(`${skipped.length} file(s) left out: one kind of content per decision (plus PDF notes).`);
    onStart({ files: kept, mode, context: ctx, words: words.trim(), analysisMode });
  }

  const ready = files.length > 0 && !!context.goal;

  return (
    <div className="relative min-h-[calc(100vh-68px)] overflow-hidden bg-[#0c0c0e] text-white">
      <StudioBackdrop />
      <div className="relative z-10 mx-auto w-full max-w-4xl px-4 pt-10 pb-16 sm:pt-14">
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#151517] px-3 py-1.5 text-[12px] text-gray-300">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            <span className="font-medium text-white">Kaizora Agent</span>
            <span className="text-gray-400">ready · reads it, finds the blockers, decides with you</span>
          </span>
          <Link href="/decision-layer/history" className="inline-flex items-center gap-1.5 text-[12px] text-gray-400 hover:text-white transition-colors">
            <History className="w-3.5 h-3.5" aria-hidden /> Past decisions
          </Link>
        </div>

        <h1 className="mt-6 text-2xl sm:text-[30px] font-semibold tracking-tight">What should we decide about your content?</h1>
        <p className="mt-1.5 text-[13px] text-gray-400">Drop it in, say what you&apos;re after, and get a readiness score, the blockers and a fix plan.</p>

        {/* The composer: files, words and Analyze in one box (the studio's prompt bar). */}
        <div
          onDragOver={(e) => {
            if (Array.from(e.dataTransfer.types).includes("Files")) {
              e.preventDefault();
              setDragging(true);
            }
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files?.length) void addFiles(e.dataTransfer.files);
          }}
          className={`mt-5 rounded-2xl bg-[#151517] border transition-[border-color,box-shadow] duration-300 ${
            dragging ? "border-rose-500/80 shadow-[0_0_0_1px_rgba(244,63,94,0.25),0_0_44px_rgba(244,63,94,0.2)]" : "border-white/10 focus-within:border-white/20 hover:border-rose-500/60 hover:shadow-[0_0_0_1px_rgba(244,63,94,0.14),0_0_44px_rgba(244,63,94,0.14)]"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 px-3 pt-3">
            <button
              type="button"
              onClick={() => input.current?.click()}
              className={`flex items-center gap-1.5 h-9 rounded-lg border border-white/10 hover:bg-white/5 text-[12px] text-gray-200 hover:text-white transition-colors ${files.length ? "w-9 justify-center" : "px-3"}`}
              aria-label="Add files"
            >
              <Plus className="w-4 h-4" aria-hidden />
              {!files.length && <span>Add your content</span>}
            </button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              accept="image/*,video/*,audio/*,.pdf,.txt,.md,.csv,.json,.html,.rtf"
              onChange={(e) => {
                if (e.target.files?.length) void addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            {files.map((f, i) => {
              const kind = fileKind(f.file) ?? "text";
              const Icon = KIND_ICON[kind];
              const primary = mode !== null && i === files.findIndex((x) => fileKind(x.file) === mode || (mode === "text" && fileKind(x.file) === "pdf"));
              return (
                <span key={`${f.file.name}-${i}`} className="group relative flex h-9 items-center gap-2 rounded-md bg-white/6 pr-2">
                  <span className="relative block w-9 h-9 shrink-0 overflow-hidden rounded-md bg-black/40">
                    {f.preview && kind === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={f.preview} alt="" className="w-full h-full object-cover" />
                    ) : f.preview && kind === "video" ? (
                      <video src={f.preview} muted playsInline className="w-full h-full object-cover" />
                    ) : (
                      <span className="grid place-items-center w-full h-full text-gray-300">
                        <Icon className="w-4 h-4" aria-hidden />
                      </span>
                    )}
                  </span>
                  <span className="max-w-[9rem] truncate text-[12px] text-gray-200">{f.file.name}</span>
                  {primary && <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-200">main</span>}
                  <button
                    type="button"
                    onClick={() => removeFile(i)}
                    className="absolute -top-1.5 -right-1.5 grid place-items-center w-4 h-4 rounded-full bg-black border border-white/25 text-gray-200 hover:bg-rose-600 hover:text-white"
                    aria-label={`Remove ${f.file.name}`}
                  >
                    <X className="w-2.5 h-2.5" aria-hidden />
                  </button>
                </span>
              );
            })}
            {!files.length && <span className="text-[12px] text-gray-500">or drop a video, image, audio or doc here</span>}
          </div>

          <textarea
            value={words}
            onChange={(e) => setWords(e.target.value.slice(0, 3000))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void analyze();
              }
            }}
            rows={3}
            placeholder={
              dictation.listening
                ? "Listening… tell the agent about it"
                : "Tell the agent about it, or tap the mic and say it: who it's for, what you want from it, what's in your way… (it fills the choices below)"
            }
            className="block w-full resize-none bg-transparent px-4 py-3 text-[14px] leading-relaxed text-white placeholder:text-gray-500 focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/6 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <div role="radiogroup" aria-label="Depth" className="flex items-center gap-0.5 rounded-full border border-white/6 bg-[#161618] p-0.5">
                {(["fast", "full"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={analysisMode === m}
                    onClick={() => setAnalysisMode(m)}
                    title={m === "fast" ? "A quick decision and next actions (under a minute for pictures)" : "The deepest breakdown, for detailed coaching (slower)"}
                    className={`h-7 rounded-full px-3 text-[12px] transition-colors ${analysisMode === m ? "bg-rose-600 text-white" : "text-gray-300 hover:text-white"}`}
                  >
                    {m === "fast" ? "Fast" : "Full depth"}
                  </button>
                ))}
              </div>
              {reading ? (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-gray-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> Reading what you wrote…
                </span>
              ) : agentRead.length ? (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-rose-200">
                  <Sparkles className="w-3.5 h-3.5" aria-hidden />
                  Got it: {agentRead.map((f) => optionLabel(f, context[f])).filter(Boolean).join(" · ")}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {cost !== null && cost > 0 && <span className="text-[12px] tabular-nums text-gray-400">{cost} credits</span>}
              {/* Speak to the agent, as in the Remix Studio: the words land in the box and fill the choices. */}
              {dictation.supported && (
                <button
                  type="button"
                  onClick={() => {
                    if (!dictation.listening) setBeforeSpeech(words);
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
              <button
                type="button"
                onClick={() => void analyze()}
                disabled={busy || reading || short}
                className={`flex items-center gap-1.5 h-9 rounded-lg px-4 text-[13px] font-medium transition-colors ${
                  ready && !short ? "bg-rose-600 hover:bg-rose-500 text-white" : "bg-white/10 text-gray-300 hover:bg-white/15"
                } disabled:opacity-50`}
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : null}
                Analyze <ArrowUp className="w-3.5 h-3.5" aria-hidden />
              </button>
            </div>
          </div>
        </div>
        {dictation.problem && <p role="status" className="mt-2 text-[12px] text-amber-200">{dictation.problem}</p>}
        {short && <p className="mt-2 text-[12px] text-amber-300">You need {cost} credits for this decision. Top up from the credits button above.</p>}
        {problem && <p className="mt-2 text-[12px] text-rose-300">{problem}</p>}

        {/* The same answers the agent used to ask for one by one, all here at once. */}
        <div className="mt-6 space-y-3">
          {INTAKE_ROWS.map((row) => (
            <div key={row.field} className={`flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3 ${row.field === "goal" && nudgeGoal ? "rounded-lg ring-1 ring-rose-500/60 p-2 -m-2" : ""}`}>
              <span className="w-36 shrink-0 text-[12px] text-gray-400">
                {row.title}
                {row.field === "goal" && <span className="text-rose-300"> *</span>}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {row.options.map((o) => {
                  const on = context[row.field] === o.id;
                  const byAgent = on && agentRead.includes(row.field);
                  return (
                    <button
                      key={o.id}
                      type="button"
                      title={o.hint}
                      aria-pressed={on}
                      onClick={() => choose(row.field, o.id)}
                      className={`inline-flex items-center gap-1 h-8 rounded-full border px-3 text-[12px] transition-colors ${
                        on ? "border-rose-500/70 bg-rose-500/15 text-white" : "border-white/10 bg-[#151517] text-gray-300 hover:border-white/25 hover:text-white"
                      }`}
                    >
                      {on && (byAgent ? <Sparkles className="w-3 h-3 text-rose-200" aria-label="set by the agent" /> : <Check className="w-3 h-3" aria-hidden />)}
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <p className="mt-6 text-[12px] text-gray-500">⌘/Ctrl + Enter to analyze</p>

        {/* What happens next: the agent's whole check, step by step (as on the studio's start). */}
        <div className="mt-8 rounded-2xl border border-white/8 bg-[#111113]/80 p-4">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-medium">Your agent runs the whole check</p>
            <p className="text-[11px] text-gray-500">Then you decide together: publish, fix it in the studio, or price it.</p>
          </div>
          <ol className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-xl border border-white/8 bg-[#151517] p-3">
                <p className="text-[10px] uppercase tracking-wider text-gray-500">Step {i + 1}</p>
                <p className="mt-1 text-[13px] text-white">{s.title}</p>
                <p className="text-[11px] text-gray-400">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>

        {recent.length > 0 && (
          <div className="mt-6">
            <div className="flex items-center justify-between">
              <p className="text-[12px] text-gray-400">Pick up where you left off</p>
              <Link href="/decision-layer/history" className="text-[12px] text-gray-400 hover:text-white">All decisions</Link>
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {recent.map((r) => (
                <Link key={r.id} href={`/decision-layer/history/${r.id}`} className="group rounded-xl border border-white/8 bg-[#151517] p-3 hover:border-white/25 transition-colors">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[12px] text-white">{r.content_name}</span>
                    {r.readiness_score !== null && <span className="shrink-0 rounded-md bg-white/6 px-1.5 py-0.5 text-[11px] tabular-nums text-gray-200">{r.readiness_score}</span>}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] text-gray-400">{r.headline ?? "Open the full decision"}</p>
                  <p className="mt-1.5 text-[10px] text-gray-500">
                    {r.decision ? `${DECISION_LABELS[r.decision] ?? r.decision} · ` : ""}
                    {formatEntryDate(r.created_at)}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
