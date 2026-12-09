// What a job costs, and how the brand's agent and the creator's agent agree.
//
// Every number is worked out here, in code, from the creator's own rate card
// and the brand's budget — the agents only write the messages around them.
// So a model can never invent a price, and a creator is never committed
// below the floor they set.
//
// The brand's agent doesn't haggle below a creator's full price when the
// budget covers it: it offers the full price. The creator's flexibility only
// comes into play when the budget is short.
//
// Pure — the node:test suite loads this file directly.

import {
  EXCLUSIVITY,
  formatFor,
  formatUsd,
  TERMS,
  USAGE,
  type PlannedDeliverable,
  type RateKey,
  type RightsTerms,
} from "./catalog.ts";

export type RateCard = Partial<Record<RateKey, number>>;

export interface CreatorTerms {
  rates: RateCard;
  minimum_cents: number;
  flexibility_percent: number;
  turnaround_days: number;
  agent_can_accept: boolean;
}

export interface PriceLine {
  format: string;
  quantity: number;
  unit_cents: number;
  subtotal_cents: number;
}

export interface PriceBreakdown {
  lines: PriceLine[];
  base_cents: number;
  rights_multiplier: number;
  rush_multiplier: number;
  /** The creator's minimum lifted the price. */
  minimum_applied: boolean;
}

export interface CreatorPrice {
  ask_cents: number;
  floor_cents: number;
  breakdown: PriceBreakdown;
}

/** A job due sooner than the creator's usual turnaround costs this much more. */
export const RUSH_MULTIPLIER = 1.25;

export function rightsMultiplier(rights: RightsTerms): number {
  const term = TERMS.find((option) => option.months === rights.term_months)?.multiplier ?? 1;
  return round2(USAGE[rights.usage].multiplier * term * EXCLUSIVITY[rights.exclusivity].multiplier);
}

/** Whole days from today to the due date, or null without one. */
export function daysUntil(dueDate: string | null | undefined, today: Date): number | null {
  if (!dueDate) return null;
  const due = Date.parse(`${dueDate}T23:59:59Z`);
  if (!Number.isFinite(due)) return null;
  return Math.floor((due - today.getTime()) / 86_400_000);
}

/**
 * Prices end in round numbers people expect on a quote: whole dollars under
 * $100, multiples of $5 above. Always rounds to the nearest step.
 */
export function roundPrice(cents: number): number {
  if (cents <= 0) return 0;
  const step = cents < 10_000 ? 100 : 500;
  return Math.max(step, Math.round(cents / step) * step);
}

/**
 * The creator's full price for this job and the least their agent may agree.
 * Null when the creator has no rate for something the job needs.
 */
export function creatorPrice(
  terms: CreatorTerms,
  plan: PlannedDeliverable[],
  rights: RightsTerms,
  timing: { dueDate: string | null; today: Date },
): CreatorPrice | null {
  const lines: PriceLine[] = [];
  for (const row of plan) {
    const format = formatFor(row.format);
    if (!format) continue;
    const unit = Math.round(Number(terms.rates[format.rateKey] ?? 0));
    if (!Number.isFinite(unit) || unit <= 0) return null;
    lines.push({ format: row.format, quantity: row.quantity, unit_cents: unit, subtotal_cents: unit * row.quantity });
  }
  if (lines.length === 0) return null;

  const base = lines.reduce((sum, line) => sum + line.subtotal_cents, 0);
  const rightsFactor = rightsMultiplier(rights);
  const days = daysUntil(timing.dueDate, timing.today);
  const rush = days !== null && days < Math.max(1, terms.turnaround_days) ? RUSH_MULTIPLIER : 1;

  const computed = roundPrice(base * rightsFactor * rush);
  const minimum = Math.max(0, Math.round(terms.minimum_cents || 0));
  const ask = Math.max(computed, minimum);
  const flexibility = Math.min(50, Math.max(0, terms.flexibility_percent || 0));
  const floor = Math.max(minimum, roundPrice(ask * (1 - flexibility / 100)));

  return {
    ask_cents: ask,
    floor_cents: Math.min(floor, ask),
    breakdown: {
      lines,
      base_cents: base,
      rights_multiplier: rightsFactor,
      rush_multiplier: rush,
      minimum_applied: minimum > computed,
    },
  };
}

/** KAIZORA's cut of a creator price. It comes out of the price: the brand pays nothing extra. */
export function feeFor(priceCents: number, feePercent: number): number {
  return Math.round((priceCents * Math.max(0, feePercent)) / 100);
}

/**
 * What the creator is paid from a quote or payment: what the brand pays, less
 * KAIZORA's fee. Also right for quotes made when the fee sat on top of the
 * price, so those keep the terms they were agreed on.
 */
export function creatorReceives(row: { total_cents: number; fee_cents: number | null }): number;
export function creatorReceives(row: { total_cents: number | null; fee_cents: number | null }): number | null;
export function creatorReceives(row: { total_cents: number | null; fee_cents: number | null }): number | null {
  if (row.total_cents == null) return null;
  return Math.max(0, row.total_cents - (row.fee_cents ?? 0));
}

export type NegotiationParty = "brand_agent" | "creator_agent";

export interface NegotiationStep {
  from: NegotiationParty;
  action: "offer" | "accept" | "counter" | "decline";
  amount_cents: number;
}

export interface NegotiationOutcome {
  status: "ready" | "needs_creator" | "over_budget";
  /** Agreed creator price, or null when there's no deal. */
  price_cents: number | null;
  /** The creator's lowest price when it's above the brand's ceiling. */
  counter_cents: number | null;
  steps: NegotiationStep[];
}

export function negotiate(input: {
  ask_cents: number;
  floor_cents: number;
  ceiling_cents: number;
  agent_can_accept: boolean;
}): NegotiationOutcome {
  const { ask_cents: ask, floor_cents: floor, ceiling_cents: ceiling } = input;
  const agreed = (price: number, steps: NegotiationStep[]): NegotiationOutcome => ({
    status: input.agent_can_accept ? "ready" : "needs_creator",
    price_cents: price,
    counter_cents: null,
    steps,
  });

  if (ask <= ceiling) {
    return agreed(ask, [
      { from: "brand_agent", action: "offer", amount_cents: ask },
      { from: "creator_agent", action: "accept", amount_cents: ask },
    ]);
  }

  if (ceiling >= floor && ceiling > 0) {
    return agreed(ceiling, [
      { from: "brand_agent", action: "offer", amount_cents: ceiling },
      { from: "creator_agent", action: "accept", amount_cents: ceiling },
    ]);
  }

  return {
    status: "over_budget",
    price_cents: null,
    counter_cents: floor,
    steps: [
      { from: "brand_agent", action: "offer", amount_cents: Math.max(0, ceiling) },
      { from: "creator_agent", action: "counter", amount_cents: floor },
      { from: "brand_agent", action: "decline", amount_cents: floor },
    ],
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Plain messages for each step, used when the model's are missing or get an amount wrong. */
export function plainMessage(
  step: NegotiationStep,
  askCents: number,
  names: { brand: string; creator: string },
  summary: string,
): string {
  const amount = formatUsd(step.amount_cents);
  switch (`${step.from}:${step.action}`) {
    case "brand_agent:offer":
      return step.amount_cents < askCents
        ? `Hi — ${names.brand} has ${amount} for ${summary}. Could ${names.creator} do it for that?`
        : `Hi — ${names.brand} would like ${summary}. ${names.creator}'s rates come to ${amount}, and we can do that.`;
    case "creator_agent:accept":
      return `${amount} works for ${names.creator}. They can start as soon as ${names.brand} confirms.`;
    case "creator_agent:counter":
      return `The lowest ${names.creator} can do this for is ${amount}.`;
    case "brand_agent:decline":
      return `${amount} is above what I can agree for ${names.brand}. I'll leave it with them to decide.`;
    default:
      return `${amount}.`;
  }
}
