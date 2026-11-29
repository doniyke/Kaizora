"use client";

import { useCallback, useEffect, useState } from "react";
import { FlaskConical, Trophy } from "lucide-react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { engagementRate } from "@/lib/enterprise/performanceRules";
import { inputClass, Notice, Panel, primaryButtonClass, ScoreBadge, secondaryButtonClass } from "../../ui";

interface Variant {
  id: string;
  label: string;
  library_asset_id: string | null;
  post: { platform: string; permalink: string | null; metrics: Record<string, number | null> | null } | null;
  score: number | null;
  value: number | null;
}

interface Test {
  id: string;
  name: string;
  campaign_name: string | null;
  metric: "decision_layer" | "views" | "engagement";
  status: "running" | "decided";
  winner_variant_id: string | null;
  variants: Variant[];
  leader_id: string | null;
  clear: boolean;
}

interface PostOption {
  id: string;
  platform: string;
  caption: string;
  campaign: string | null;
  metrics: Record<string, number | null> | null;
}

const METRIC_LABELS = { decision_layer: "Decision Layer score", views: "Views", engagement: "Engagement" } as const;

/** Versions of a creative side by side, and which one wins. */
export function CreativeTests({ clientId, clientName, files }: { clientId: string; clientName: string; files: Array<{ id: string; title: string | null; file_name: string | null; score: number | null }> }) {
  const [tests, setTests] = useState<Test[]>([]);
  const [posts, setPosts] = useState<PostOption[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [metric, setMetric] = useState<Test["metric"]>("decision_layer");
  const [picked, setPicked] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ tests: Test[]; posts: PostOption[] }>(`/api/agency/clients/${clientId}/tests`)
      .then((data) => {
        if (cancelled) return;
        setTests(data.tests);
        setPosts(data.posts);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [clientId, version]);

  const options =
    metric === "decision_layer"
      ? files.map((f) => ({ id: f.id, label: f.title || f.file_name || "File", detail: f.score != null ? `${f.score}/100` : "not scored yet" }))
      : posts.map((p) => ({ id: p.id, label: `${p.platform}: ${p.caption.slice(0, 50) || "post"}`, detail: p.campaign ?? "" }));

  const create = async () => {
    setNotice(null);
    try {
      await postJson(`/api/agency/clients/${clientId}/tests`, {
        name,
        metric,
        variants: picked.map((id, i) => ({ label: `Version ${String.fromCharCode(65 + i)}`, ...(metric === "decision_layer" ? { library_asset_id: id } : { post_id: id }) })),
      });
      setCreating(false);
      setPicked([]);
      setName("");
      refresh();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    }
  };

  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.06] text-gray-300" aria-hidden>
            <FlaskConical className="h-4 w-4" />
          </span>
          Creative tests
        </span>
      }
      description="Put versions of a creative side by side (different hooks, scenes or cuts) and see which wins on the Decision Layer's score, or on views and engagement once they're posted."
      actions={
        <button type="button" onClick={() => setCreating((v) => !v)} className={secondaryButtonClass} aria-expanded={creating}>
          {creating ? "Close" : "New test"}
        </button>
      }
    >
      {creating && (
        <div className="mb-4 space-y-3 rounded-xl border border-white/[0.08] bg-[#0d0d0f] p-3">
          <div className="grid gap-2 md:grid-cols-2">
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder={`e.g. ${clientName}: opening hooks`} maxLength={120} />
            <select
              value={metric}
              onChange={(e) => {
                setMetric(e.target.value as Test["metric"]);
                setPicked([]);
              }}
              className={inputClass}
            >
              <option value="decision_layer">Compare Decision Layer scores (library files)</option>
              <option value="views">Compare views (posts)</option>
              <option value="engagement">Compare engagement (posts)</option>
            </select>
          </div>
          {options.length === 0 ? (
            <p className="text-[12px] text-gray-400">{metric === "decision_layer" ? "Add files to this client first." : "No posts from this client's campaigns yet."}</p>
          ) : (
            <ul className="max-h-56 space-y-1 overflow-y-auto">
              {options.map((o) => {
                const index = picked.indexOf(o.id);
                return (
                  <li key={o.id}>
                    <label className="flex cursor-pointer items-center gap-2 text-[12px] text-gray-200">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-rose-500"
                        checked={index >= 0}
                        disabled={index < 0 && picked.length >= 6}
                        onChange={() => setPicked(index >= 0 ? picked.filter((p) => p !== o.id) : [...picked, o.id])}
                      />
                      {index >= 0 && <span className="text-rose-200">{String.fromCharCode(65 + index)}</span>}
                      <span className="min-w-0 flex-1 truncate">{o.label}</span>
                      <span className="text-gray-400">{o.detail}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <button type="button" disabled={!name.trim() || picked.length < 2} onClick={create} className={primaryButtonClass}>
            Start the test ({picked.length} versions)
          </button>
        </div>
      )}
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      {tests.length === 0 ? (
        <p className="text-[13px] text-gray-400">No tests yet. Make versions in the Studio (ask the agent for three different opening hooks), save them to the library, then compare them here.</p>
      ) : (
        <ul className="space-y-4">
          {tests.map((test) => (
            <li key={test.id} className="rounded-xl border border-white/[0.06] p-3">
              <p className="text-[13px] font-medium text-white">
                {test.name} <span className="font-normal text-gray-400">· by {METRIC_LABELS[test.metric].toLowerCase()}</span>
              </p>
              <ul className="mt-2 space-y-1.5">
                {test.variants.map((v) => {
                  const won = test.winner_variant_id === v.id;
                  const leading = test.status === "running" && test.leader_id === v.id;
                  return (
                    <li key={v.id} className="flex flex-wrap items-center gap-2 text-[12px]">
                      <span className={`min-w-0 flex-1 truncate ${won ? "text-emerald-200" : "text-gray-200"}`}>
                        {won && <Trophy className="mr-1 inline h-3.5 w-3.5" aria-hidden />}
                        {v.label}
                        {v.post?.permalink && (
                          <a href={v.post.permalink} target="_blank" rel="noreferrer" className="ml-2 text-gray-400 underline underline-offset-2">
                            post
                          </a>
                        )}
                      </span>
                      {test.metric === "decision_layer" ? (
                        <ScoreBadge score={v.score} />
                      ) : (
                        <span className="tabular-nums text-gray-300">
                          {v.post?.metrics?.views != null ? `${v.post.metrics.views.toLocaleString("en-US")} views` : "no numbers yet"}
                          {engagementRate(v.post?.metrics) != null ? ` · ${engagementRate(v.post?.metrics)}%` : ""}
                        </span>
                      )}
                      {leading && <span className="text-[11px] text-amber-200">{test.clear ? "clear lead" : "leading"}</span>}
                      {test.status === "running" && (
                        <button type="button" className="text-[11px] text-gray-400 underline underline-offset-2 hover:text-white" onClick={() => postJson(`/api/agency/clients/${clientId}/tests/${test.id}`, { winner: v.id }).then(refresh).catch((err: Error) => setNotice({ tone: "error", text: err.message }))}>
                          Pick as winner
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
