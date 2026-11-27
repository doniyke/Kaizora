"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Cpu, Info, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import type { TierStatus } from "@/lib/ai/modelSettings";
import { hasPrice, priceSummary } from "@/lib/ai/modelPricing";
import { SUGGESTIONS_CHECKED, type ModelTier } from "@/lib/ai/modelTiers";

interface Outcome {
  tone: "good" | "bad";
  message: string;
  details?: string;
}

export default function AiModelsPage() {
  const [token, setToken] = useState("");
  const [tiers, setTiers] = useState<TierStatus[] | null>(null);
  const [provider, setProvider] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [inputs, setInputs] = useState<Partial<Record<ModelTier, string>>>({});
  const [testing, setTesting] = useState<ModelTier | null>(null);
  const [outcomes, setOutcomes] = useState<Partial<Record<ModelTier, Outcome>>>({});

  useEffect(() => {
    async function init() {
      const session = await supabase.auth.getSession();
      const accessToken = session.data.session?.access_token || "";
      setToken(accessToken);
      try {
        const res = await fetch("/api/admin/ai-models", { headers: { Authorization: `Bearer ${accessToken}` } });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Couldn't load the models.");
        setTiers(data.tiers);
        setProvider(data.provider);
        setLoadError(data.db_error || null);
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : "Couldn't load the models.");
      }
    }
    void init();
  }, []);

  async function testAndSave(status: TierStatus) {
    const model = (inputs[status.tier] ?? status.active).trim();
    setTesting(status.tier);
    setOutcomes((current) => ({ ...current, [status.tier]: undefined }));
    try {
      const res = await fetch("/api/admin/ai-models", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ tier: status.tier, model }),
      });
      const data = await res.json();
      if (!res.ok) {
        setOutcomes((current) => ({ ...current, [status.tier]: { tone: "bad", message: data.error, details: data.details } }));
        return;
      }
      setTiers(data.tiers);
      setInputs((current) => ({ ...current, [status.tier]: undefined }));
      setOutcomes((current) => ({
        ...current,
        [status.tier]: {
          tone: "good",
          message: `${model} passed in ${(data.test_ms / 1000).toFixed(1)}s and is saved. It's live everywhere within a minute.`,
        },
      }));
    } catch (error) {
      setOutcomes((current) => ({
        ...current,
        [status.tier]: { tone: "bad", message: error instanceof Error ? error.message : "The request failed." },
      }));
    } finally {
      setTesting(null);
    }
  }

  return (
    <div className="max-w-4xl space-y-6 p-6 md:p-8">
      <header>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight flex items-center gap-2 text-white">
          <Cpu size={22} /> AI Models
        </h1>
        <p className="mt-1 text-sm text-gray-400">
          Everything on KAIZORA runs on one of these three tiers. Change a model here and every feature on that tier moves
          to it. Customers who connected their own model aren&apos;t affected.
        </p>
      </header>

      <div className="flex gap-2 rounded-xl border border-white/10 bg-[#121214] p-4 text-xs text-gray-400">
        <Info size={16} className="mt-0.5 shrink-0" />
        <p>
          Before saving, each model gets a real call with an image and audio through {provider || "the live Google API"}. If
          that fails, nothing changes and the current model keeps running.
        </p>
      </div>

      {loadError && (
        <p className="flex items-center gap-2 text-sm text-amber-300">
          <AlertTriangle size={16} /> {loadError}
        </p>
      )}

      {tiers === null && !loadError && <Loader2 size={20} className="animate-spin text-gray-500" />}

      {tiers?.map((status) => {
        const value = inputs[status.tier] ?? status.active;
        const trimmed = value.trim();
        const outcome = outcomes[status.tier];
        const price = priceSummary(trimmed);
        const busy = testing !== null;
        return (
          <section key={status.tier} className="space-y-3 rounded-2xl border border-white/10 bg-[#121214] p-5">
            <div>
              <h2 className="text-base text-white">{status.label}</h2>
              <p className="mt-0.5 text-xs text-gray-500">{status.use}</p>
            </div>
            <p className="text-sm text-gray-300">
              Running now: <code className="text-white">{status.active}</code>
              {status.isDefault ? <span className="text-gray-500"> (default)</span> : null}
            </p>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                aria-label={`${status.label} model ID`}
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-white outline-none focus:border-white/30"
                value={value}
                maxLength={80}
                spellCheck={false}
                onChange={(event) => setInputs((current) => ({ ...current, [status.tier]: event.target.value }))}
              />
              <button
                className="flex items-center justify-center gap-2 rounded-lg bg-white px-4 py-2 text-sm text-black transition hover:bg-gray-200 disabled:opacity-40"
                disabled={busy || !trimmed || trimmed === status.active}
                onClick={() => void testAndSave(status)}
              >
                {testing === status.tier && <Loader2 size={14} className="animate-spin" />}
                {testing === status.tier ? "Testing…" : "Test and save"}
              </button>
            </div>

            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
              {[...status.suggested, status.defaultModel]
                .filter((model) => model !== trimmed)
                .map((model) => (
                  <button
                    key={model}
                    className="text-gray-400 underline underline-offset-2 hover:text-white"
                    onClick={() => setInputs((current) => ({ ...current, [status.tier]: model }))}
                  >
                    Use {model}
                    {/* Only the first suggestion is the recommendation; the others are offered to compare (Argon, 2026-11-27). */}
                    {model === status.defaultModel ? " (default)" : model === status.suggested[0] ? ` (recommended, ${SUGGESTIONS_CHECKED})` : ""}
                  </button>
                ))}
            </div>

            <p className="text-xs text-gray-500">
              {price
                ? `Price per 1M tokens, input / output: ${price}.`
                : hasPrice(trimmed)
                  ? null
                  : "This model isn't in the price table yet, so AI Costs will estimate it at Pro rates."}
            </p>

            {outcome && (
              <div className={`rounded-lg p-3 text-sm ${outcome.tone === "good" ? "bg-emerald-500/10 text-emerald-300" : "bg-red-500/10 text-red-300"}`}>
                <p className="flex items-start gap-2">
                  {outcome.tone === "good" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
                  {outcome.message}
                </p>
                {outcome.details && <p className="mt-2 break-words font-mono text-xs opacity-80">{outcome.details}</p>}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
