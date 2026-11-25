// What each Google model costs, in USD per 1,000,000 tokens: the one table the
// usage logs, the AI Costs page and the model settings page all read.
//
// Rates come from the Gemini API pricing page, checked 2026-11-26. Add a model
// here when it's adopted: until then its spend is estimated at Pro rates. A
// price change Google has announced goes in with its date, so logged costs
// stay right on the day it starts.
//
// Audio is priced at the input rate where Google doesn't list it separately.
// Cached input is 10% of the input rate unless a model says otherwise.
//
// Pure — the node:test suite loads this file directly, and admin pages use it.

export interface ModelPrice {
  inputText: number;
  inputAudio: number;
  cachedInput: number;
  output: number;
  // Long-context tier (prompts above `highThreshold` tokens). Infinity = no tier.
  highThreshold: number;
  highInputText: number;
  highInputAudio: number;
  highCachedInput: number;
  highOutput: number;
}

function flat(input: number, output: number, audio = input, cached = input / 10): ModelPrice {
  return {
    inputText: input,
    inputAudio: audio,
    cachedInput: cached,
    output,
    highThreshold: Infinity,
    highInputText: input,
    highInputAudio: audio,
    highCachedInput: cached,
    highOutput: output,
  };
}

interface PricedModel {
  label: string;
  /** Oldest first; `from` is the first UTC day the rate applies. */
  rates: Array<ModelPrice & { from?: string }>;
}

const PRO_3_1: ModelPrice = {
  inputText: 2.0,
  inputAudio: 2.0,
  cachedInput: 0.2,
  output: 12.0,
  highThreshold: 200_000,
  highInputText: 4.0,
  highInputAudio: 4.0,
  highCachedInput: 0.4,
  highOutput: 18.0,
};

const MODELS: Record<string, PricedModel> = {
  // Gemini 4 Carbon, Neon and Hydrogen: GA 2026-11-10, -18 and -12 (Standard tier).
  "gemini-4-carbon": {
    label: "Gemini 4 Carbon",
    rates: [flat(2, 10, 2, 0.1), { ...flat(4, 20, 4, 0.2), from: "2026-12-01" }],
  },
  "gemini-4-neon": { label: "Gemini 4 Neon", rates: [flat(3, 15, 3, 0.15)] },
  "gemini-4-hydrogen": { label: "Gemini 4 Hydrogen", rates: [flat(1.5, 7.5, 1.5, 0.075)] },
  "gemini-4-argon": {
    label: "Gemini 4 Argon",
    rates: [flat(2, 10, 2, 0.1), { ...flat(4, 20, 4, 0.2), from: "2026-12-01" }],
  },
  "gemini-3.8-flash": {
    label: "Gemini 3.8 Flash",
    rates: [flat(0.75, 3.75), { ...flat(1.5, 7.5), from: "2027-01-01" }],
  },
  "gemini-3.5-flash-lite": { label: "Gemini 3.5 Flash-Lite", rates: [flat(0.3, 2.5)] },
  "gemini-3.1-pro-preview": { label: "Gemini 3.1 Pro Preview", rates: [PRO_3_1] },
  "gemini-3-flash-preview": { label: "Gemini 3 Flash Preview", rates: [flat(0.5, 3, 1)] },
  "gemini-3.1-flash-lite": { label: "Gemini 3.1 Flash-Lite", rates: [flat(0.25, 1.5, 0.5)] },
};

export const PRICED_MODELS = Object.keys(MODELS);

function modelName(model: string): string {
  return model.replace(/^vertex:/, "").replace(/^models\//, "");
}

function rateAt(priced: PricedModel, at: Date): ModelPrice & { from?: string } {
  const day = at.toISOString().slice(0, 10);
  return priced.rates.filter((rate) => !rate.from || rate.from <= day).at(-1) ?? priced.rates[0];
}

export function hasPrice(model: string): boolean {
  return modelName(model) in MODELS;
}

export function modelLabel(model: string): string {
  return MODELS[modelName(model)]?.label ?? modelName(model);
}

/** The rate on a given day. An unknown model is estimated at Pro rates, so cost is never logged as zero. */
export function priceFor(model: string, at: Date = new Date()): ModelPrice {
  return rateAt(MODELS[modelName(model)] ?? MODELS["gemini-3.1-pro-preview"], at);
}

const money = (amount: number) => `$${Number(amount.toFixed(2))}`;
const rateText = (rate: ModelPrice) => `${money(rate.inputText)} / ${money(rate.output)}`;

/** "$2 / $10, then $4 / $20 from 2026-12-01" (input / output), or null for a model with no price. */
export function priceSummary(model: string, at: Date = new Date()): string | null {
  const priced = MODELS[modelName(model)];
  if (!priced) return null;
  const current = rateAt(priced, at);
  const day = at.toISOString().slice(0, 10);
  const next = priced.rates.find((rate) => rate.from && rate.from > day);
  return next ? `${rateText(current)}, then ${rateText(next)} from ${next.from}` : rateText(current);
}
