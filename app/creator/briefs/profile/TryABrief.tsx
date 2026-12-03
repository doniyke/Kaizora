"use client";

// What a brief would pay, worked out with the creator's own rates and rules as they type them.

import { useState } from "react";
import { inputClass } from "@/app/campaigns/ui";
import { formatUsd, RATE_KEYS, TERMS, USAGE, type RateKey, type Usage } from "@/lib/campaigns/catalog";
import type { CreatorTerms } from "@/lib/campaigns/pricing";
import { rateExample, type ExampleBrief } from "@/lib/campaigns/rateExample";

export default function TryABrief({ terms, feePercent }: { terms: CreatorTerms; feePercent: number }) {
  const offered = (Object.keys(RATE_KEYS) as RateKey[]).filter((key) => Number(terms.rates[key]) > 0);
  const [brief, setBrief] = useState<ExampleBrief>({ work: "short_video", pieces: 2, usage: "organic", term_months: 3, exclusive: false, rush: false });
  const change = (patch: Partial<ExampleBrief>) => setBrief({ ...brief, ...patch });
  const work = offered.includes(brief.work) ? brief.work : offered[0];
  const example = work ? rateExample(terms, { ...brief, work }, feePercent) : null;

  return (
    <div className="mt-5 rounded-xl border border-white/[0.08] bg-[#0d0d0f] p-4">
      <p className="text-sm font-medium text-white">Try a brief</p>
      {!example || !work ? (
        <p className="mt-1 text-xs text-gray-400">Add a rate above to see what a job would pay you and what your agent would agree to.</p>
      ) : (
        <>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <select className={inputClass} aria-label="Kind of work" value={work} onChange={(e) => change({ work: e.target.value as RateKey })}>
              {offered.map((key) => <option key={key} value={key}>{RATE_KEYS[key].label}</option>)}
            </select>
            <select className={inputClass} aria-label="How many pieces" value={brief.pieces} onChange={(e) => change({ pieces: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 10].map((n) => <option key={n} value={n}>{n === 1 ? "1 piece" : `${n} pieces`}</option>)}
            </select>
            <select className={inputClass} aria-label="Where the brand uses it" value={brief.usage} onChange={(e) => change({ usage: e.target.value as Usage })}>
              {(Object.keys(USAGE) as Usage[]).map((key) => <option key={key} value={key}>{USAGE[key].label}</option>)}
            </select>
            <select className={inputClass} aria-label="For how long" value={brief.term_months} onChange={(e) => change({ term_months: Number(e.target.value) })}>
              {TERMS.map((term) => <option key={term.months} value={term.months}>{term.months === 0 ? "Forever" : `For ${term.label}`}</option>)}
            </select>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-300">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-red-500" checked={brief.exclusive} onChange={(e) => change({ exclusive: e.target.checked })} /> Only this brand may use it
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-red-500" checked={brief.rush} onChange={(e) => change({ rush: e.target.checked })} /> Due sooner than your {terms.turnaround_days}-day turnaround
            </label>
          </div>

          <dl className="mt-4 space-y-1.5 border-t border-white/[0.06] pt-4 text-[13px]">
            <Row label="Your rate" value={example.base} />
            {example.extras.map((extra) => <Row key={extra.label} label={extra.label} value={extra.percent} />)}
            {example.minimumApplied && <Row label="Raised to the least you take for a job" value={formatUsd(example.brandPays)} />}
            <Row label="The brand pays" value={formatUsd(example.brandPays)} />
            <Row label={`KAIZORA's ${feePercent}% fee`} value={`−${formatUsd(example.fee)}`} />
            <div className="flex items-baseline justify-between gap-4 pt-1">
              <dt className="font-medium text-white">You receive</dt>
              <dd className="text-xl font-semibold tabular-nums text-white">{formatUsd(example.youReceive)}</dd>
            </div>
          </dl>

          <p className="mt-4 text-xs font-medium text-gray-300">What your agent does with this brief</p>
          <ul className="mt-2 space-y-2 text-xs">
            {example.agent.map((line) => (
              <li key={line.budget} className="grid gap-0.5 sm:grid-cols-[130px_1fr] sm:gap-3">
                <span className="tabular-nums text-gray-200">{line.budget}</span>
                <span className="text-gray-400">{line.does}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-gray-400">{label}</dt>
      <dd className="text-right tabular-nums text-gray-200">{value}</dd>
    </div>
  );
}
