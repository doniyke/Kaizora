"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { PASS_MARK } from "@/lib/enterprise/training";
import { Notice, Panel, primaryButtonClass, secondaryButtonClass } from "../../ui";

interface ModuleView {
  key: string;
  title: string;
  summary: string;
  minutes: number;
  lessons: Array<{ key: string; title: string; body: string[]; action?: { label: string; href: string }; done: boolean }>;
  quiz: Array<{ question: string; options: string[] }>;
  progress: { lessons_done: number; lessons: number; quiz_score: number | null; complete: boolean };
}

export default function ModulePage() {
  const { moduleKey } = useParams<{ moduleKey: string }>();
  const [module, setModule] = useState<ModuleView | null>(null);
  const [next, setNext] = useState<{ key: string; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<number[]>([]);
  const [result, setResult] = useState<{ score: number; passed: boolean; correct: boolean[]; explanations: string[] } | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    agencyFetch<{ modules: ModuleView[] }>("/api/agency/learn")
      .then((data) => {
        const index = data.modules.findIndex((m) => m.key === moduleKey);
        if (index < 0) return setError("That module doesn't exist.");
        setModule(data.modules[index]);
        const following = data.modules[index + 1];
        setNext(following ? { key: following.key, title: following.title } : null);
      })
      .catch((err: Error) => setError(err.message));
  }, [moduleKey, version]);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!module) return <Skeleton className="h-96 w-full bg-white/10" />;

  const markDone = async (lesson: string) => {
    await postJson("/api/agency/learn", { lesson }).catch(() => undefined);
    refresh();
  };
  const submitQuiz = async () => {
    const scored = await postJson<{ score: number; passed: boolean; correct: boolean[]; explanations: string[] }>("/api/agency/learn", { quiz: module.key, answers });
    setResult(scored);
    refresh();
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <Link href="/agency/learn" className="inline-block text-[13px] text-gray-400 hover:text-white">
        ← All modules
      </Link>
      <section className="rounded-2xl border border-white/[0.06] bg-[#121214] p-5 md:p-6">
        <p className="text-[12px] uppercase tracking-[0.2em] text-gray-400">Training · {module.minutes} min</p>
        <h2 className="mt-2 text-2xl font-semibold text-white">{module.title}</h2>
        <p className="mt-1 text-[13px] text-gray-400">{module.summary}</p>
        {module.progress.complete && (
          <p className="mt-3 inline-flex items-center gap-1.5 text-[13px] text-emerald-300">
            <CheckCircle2 className="h-4 w-4" aria-hidden /> Complete
          </p>
        )}
      </section>

      {module.lessons.map((lesson, index) => (
        <Panel
          key={lesson.key}
          title={
            <span className="inline-flex items-center gap-2">
              {lesson.done ? <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-label="Done" /> : <span className="text-gray-400">{index + 1}.</span>}
              {lesson.title}
            </span>
          }
        >
          <div className="space-y-2 text-[14px] leading-relaxed text-gray-200">
            {lesson.body.map((line, i) =>
              line.startsWith("- ") ? (
                <p key={i} className="flex gap-2 pl-1">
                  <span className="text-gray-500" aria-hidden>
                    •
                  </span>
                  <span>{line.slice(2)}</span>
                </p>
              ) : (
                <p key={i}>{line}</p>
              ),
            )}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {lesson.action && (
              <Link href={lesson.action.href} className={secondaryButtonClass} onClick={() => !lesson.done && void markDone(lesson.key)}>
                {lesson.action.label}
              </Link>
            )}
            {!lesson.done && (
              <button type="button" onClick={() => markDone(lesson.key)} className={secondaryButtonClass}>
                Mark as done
              </button>
            )}
          </div>
        </Panel>
      ))}

      <Panel title="Quick quiz" description={`Pass with ${PASS_MARK}% to complete the module. Your best score is kept.`}>
        <ol className="space-y-5">
          {module.quiz.map((q, i) => (
            <li key={i}>
              <p className="text-[14px] text-white">
                {i + 1}. {q.question}
              </p>
              <div className="mt-2 space-y-1.5">
                {q.options.map((option, j) => (
                  <label key={j} className="flex cursor-pointer items-center gap-2 text-[13px] text-gray-200">
                    <input
                      type="radio"
                      name={`q${i}`}
                      className="h-4 w-4 accent-rose-500"
                      checked={answers[i] === j}
                      onChange={() => {
                        const nextAnswers = [...answers];
                        nextAnswers[i] = j;
                        setAnswers(nextAnswers);
                        setResult(null);
                      }}
                    />
                    {option}
                  </label>
                ))}
              </div>
              {result && (
                <p className={`mt-1.5 text-[12px] ${result.correct[i] ? "text-emerald-300" : "text-rose-300"}`}>
                  {result.correct[i] ? "Right. " : "Not quite. "}
                  {result.explanations[i]}
                </p>
              )}
            </li>
          ))}
        </ol>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button type="button" disabled={answers.filter((a) => a !== undefined).length < module.quiz.length} onClick={submitQuiz} className={primaryButtonClass}>
            Check my answers
          </button>
          {result && <span className={`text-[13px] ${result.passed ? "text-emerald-300" : "text-gray-300"}`}>{result.score}% {result.passed ? "· passed" : "· try again"}</span>}
          {next && result?.passed && (
            <Link href={`/agency/learn/${next.key}`} className={secondaryButtonClass}>
              Next: {next.title}
            </Link>
          )}
        </div>
      </Panel>
    </div>
  );
}
