// "Try a brief" on the Campaign profile page: what a job would pay this creator and what their agent would
// do, from the same rules the real matching uses (Charles 2026-11-30, on the rates card: "I'm not sure if
// this card gives enough detail").
//
// Pure — the node:test suite loads this file directly.

import { EXCLUSIVITY, formatUsd, FORMATS, TERMS, USAGE, type RateKey, type RightsTerms, type Usage } from "./catalog.ts";
import { creatorPrice, feeFor, RUSH_MULTIPLIER, type CreatorTerms } from "./pricing.ts";

export interface ExampleBrief {
  work: RateKey;
  pieces: number;
  usage: Usage;
  term_months: number;
  exclusive: boolean;
  /** Due sooner than the creator's usual turnaround. */
  rush: boolean;
}

export interface RateExample {
  /** "$100 × 2 pieces = $200" */
  base: string;
  /** What the brief adds: ["Organic and paid ads", "+30%"]. */
  extras: Array<{ label: string; percent: string }>;
  minimumApplied: boolean;
  brandPays: number;
  fee: number;
  youReceive: number;
  /** What the agent does at each budget, best first. */
  agent: Array<{ budget: string; does: string }>;
}

const plus = (multiplier: number) => `+${Math.round((multiplier - 1) * 100)}%`;

/** Null when the creator has no rate for this kind of work. */
export function rateExample(terms: CreatorTerms, brief: ExampleBrief, feePercent: number, today = new Date()): RateExample | null {
  const format = FORMATS.find((f) => f.rateKey === brief.work);
  if (!format) return null;
  const rights: RightsTerms = { usage: brief.usage, term_months: brief.term_months, territory: "worldwide", exclusivity: brief.exclusive ? "exclusive" : "none" };
  const price = creatorPrice(terms, [{ format: format.key, quantity: brief.pieces }], rights, { dueDate: brief.rush ? today.toISOString().slice(0, 10) : null, today });
  if (!price) return null;

  const term = TERMS.find((t) => t.months === brief.term_months);
  const extras = [
    { label: USAGE[brief.usage].label, multiplier: USAGE[brief.usage].multiplier },
    { label: term?.months === 0 ? "Use forever" : `Use for ${term?.label ?? "3 months"}`, multiplier: term?.multiplier ?? 1 },
    { label: "Only this brand may use it", multiplier: rights.exclusivity === "exclusive" ? EXCLUSIVITY.exclusive.multiplier : 1 },
    { label: "Due sooner than your turnaround", multiplier: brief.rush ? RUSH_MULTIPLIER : 1 },
  ].filter((e) => e.multiplier > 1).map((e) => ({ label: e.label, percent: plus(e.multiplier) }));

  const { ask_cents: ask, floor_cents: floor, breakdown } = price;
  const unit = breakdown.lines[0].unit_cents;
  const fee = feeFor(ask, feePercent);
  const next = terms.agent_can_accept ? "The brand can hire you right away." : "You confirm it within 48 hours.";
  return {
    base: brief.pieces === 1 ? `${formatUsd(unit)} for 1 piece` : `${formatUsd(unit)} × ${brief.pieces} pieces = ${formatUsd(breakdown.base_cents)}`,
    extras,
    minimumApplied: breakdown.minimum_applied,
    brandPays: ask,
    fee,
    youReceive: ask - fee,
    agent: [
      { budget: `${formatUsd(ask)} or more`, does: `Agrees your full price, ${formatUsd(ask)}. ${next}` },
      ...(floor < ask ? [{ budget: `${formatUsd(floor)} to ${formatUsd(ask)}`, does: `Agrees to the budget, inside the ${terms.flexibility_percent}% you allow. ${next}` }] : []),
      { budget: `Under ${formatUsd(floor)}`, does: `Says no, and tells the brand ${formatUsd(floor)} is the least you'd take for this job.` },
    ],
  };
}
