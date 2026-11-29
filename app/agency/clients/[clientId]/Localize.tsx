"use client";

import { useCallback, useEffect, useState } from "react";
import { Languages } from "lucide-react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { DUB_CONSENT_TEXT, DUB_LANGUAGES } from "@/lib/remix/dubRules";
import { Notice, Panel, primaryButtonClass, relativeTime, secondaryButtonClass } from "../../ui";

const NAMES = new Intl.DisplayNames(["en"], { type: "language" });

interface Batch {
  id: string;
  campaign_name: string | null;
  languages: string[];
  status: string;
  created_at: string;
  total: number;
  done: number;
  failed: number;
  credits: number;
  errors: string[];
}

/** Dub every Studio result of this client (or one campaign) into several languages in one go. */
export function Localize({ clientId, clientName, campaign }: { clientId: string; clientName: string; campaign: string | null }) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [open, setOpen] = useState(false);
  const [languages, setLanguages] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ localizations: Batch[] }>(`/api/agency/clients/${clientId}/localize`)
      .then((data) => !cancelled && setBatches(data.localizations))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [clientId, version]);

  const running = batches.some((b) => b.status === "running");
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(refresh, 15_000);
    return () => clearInterval(timer);
  }, [running, refresh]);

  const start = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const result = await postJson<{ results: number; dubs: number }>(`/api/agency/clients/${clientId}/localize`, { languages, campaign, voice_consent: true });
      setNotice({ tone: "success", text: `Dubbing ${result.results} results into ${languages.length} languages (${result.dubs} dubs). It runs in the background.` });
      setOpen(false);
      setLanguages([]);
      setConsent(false);
      refresh();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.06] text-gray-300" aria-hidden>
            <Languages className="h-4 w-4" />
          </span>
          Localize for more markets
        </span>
      }
      description={`Every Studio result of ${clientName}${campaign ? ` in ${campaign}` : ""} dubbed into the languages you choose, in one go. Priced per started minute, as in the Studio.`}
      actions={
        <button type="button" onClick={() => setOpen((v) => !v)} className={secondaryButtonClass} aria-expanded={open}>
          {open ? "Close" : "Localize"}
        </button>
      }
    >
      {open && (
        <div className="mb-4 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {DUB_LANGUAGES.map((code) => {
              const on = languages.includes(code);
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setLanguages(on ? languages.filter((l) => l !== code) : [...languages, code])}
                  className={`rounded-full border px-2.5 py-1 text-[12px] ${on ? "border-rose-500 bg-rose-500/15 text-white" : "border-white/10 text-gray-300 hover:border-white/30"}`}
                >
                  {NAMES.of(code) ?? code}
                </button>
              );
            })}
          </div>
          <label className="flex items-start gap-2 text-[12px] text-gray-300">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-rose-500" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            {DUB_CONSENT_TEXT}
          </label>
          <button type="button" disabled={busy || !consent || languages.length === 0} onClick={start} className={primaryButtonClass}>
            {busy ? "Starting…" : `Dub into ${languages.length || "…"} languages`}
          </button>
        </div>
      )}
      {notice && (
        <div className="mb-3">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      )}
      {batches.length === 0 ? (
        <p className="text-[13px] text-gray-400">No localizations yet. Dubs appear on each Studio result, under its languages.</p>
      ) : (
        <ul className="divide-y divide-white/[0.06]">
          {batches.map((b) => (
            <li key={b.id} className="py-2.5 text-[13px]">
              <p className="text-white">
                {b.languages.map((l) => NAMES.of(l) ?? l).join(", ")}
                {b.campaign_name ? ` · ${b.campaign_name}` : ""}
              </p>
              <p className="text-[12px] text-gray-400">
                {b.done} of {b.total} done{b.failed ? ` · ${b.failed} didn't work` : ""} · {b.credits} credits · {b.status === "running" ? "running" : "finished"} · {relativeTime(b.created_at)}
                {b.status === "running" && (
                  <button type="button" className="ml-2 underline underline-offset-2" onClick={() => postJson(`/api/agency/clients/${clientId}/localize`, { resume: b.id }).then(refresh)}>
                    Nudge
                  </button>
                )}
              </p>
              {b.errors.length > 0 && <p className="text-[12px] text-amber-300">{b.errors.join(" · ")}</p>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
