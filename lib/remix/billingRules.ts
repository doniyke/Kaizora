// Automatic-retry billing for remix jobs. Superadmin sets the rules at
// runtime (platform_settings); these pure helpers normalise them and turn a
// base action cost into what is reserved and what the creator is shown.

export const RETRY_BILLING_MODES = ["reserve_refund", "free", "per_attempt"] as const;
export type RetryBillingMode = (typeof RETRY_BILLING_MODES)[number];

export const RETRY_BILLING_KEYS = {
  mode: "remix_retry_billing_mode",
  maxRetries: "remix_max_auto_retries",
  retryCostPercent: "remix_retry_cost_percent",
} as const;

export type RetryBillingSettings = {
  mode: RetryBillingMode;
  /** Automatic corrections allowed per job (0–5). */
  maxRetries: number;
  /** per_attempt only: a retry costs this % of the base cost (0–100). */
  retryCostPercent: number;
};

export const DEFAULT_RETRY_BILLING: RetryBillingSettings = {
  mode: "reserve_refund",
  maxRetries: 2,
  retryCostPercent: 100,
};

export const MAX_AUTO_RETRIES_LIMIT = 5;

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export function isRetryBillingMode(value: unknown): value is RetryBillingMode {
  return typeof value === "string" && (RETRY_BILLING_MODES as readonly string[]).includes(value);
}

/** Settings from platform_settings rows, with defaults for anything missing or invalid. */
export function normalizeRetryBilling(
  rows: Array<{ key: string; value_number?: number | null; value_text?: string | null }> | null | undefined,
): RetryBillingSettings {
  const byKey = new Map((rows || []).map((r) => [r.key, r]));
  const mode = byKey.get(RETRY_BILLING_KEYS.mode)?.value_text;
  return {
    mode: isRetryBillingMode(mode) ? mode : DEFAULT_RETRY_BILLING.mode,
    maxRetries: clampInt(
      byKey.get(RETRY_BILLING_KEYS.maxRetries)?.value_number,
      0,
      MAX_AUTO_RETRIES_LIMIT,
      DEFAULT_RETRY_BILLING.maxRetries,
    ),
    retryCostPercent: clampInt(
      byKey.get(RETRY_BILLING_KEYS.retryCostPercent)?.value_number,
      0,
      100,
      DEFAULT_RETRY_BILLING.retryCostPercent,
    ),
  };
}

/** Validates superadmin input strictly (no silent clamping on save). */
export function validateRetryBillingInput(
  input: unknown,
): { ok: true; settings: RetryBillingSettings } | { ok: false; error: string } {
  const o = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  if (!isRetryBillingMode(o.mode)) return { ok: false, error: "Choose a valid billing mode." };
  const maxRetries = Number(o.maxRetries);
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > MAX_AUTO_RETRIES_LIMIT) {
    return { ok: false, error: `Max automatic retries must be a whole number from 0 to ${MAX_AUTO_RETRIES_LIMIT}.` };
  }
  const retryCostPercent = Number(o.retryCostPercent);
  if (!Number.isInteger(retryCostPercent) || retryCostPercent < 0 || retryCostPercent > 100) {
    return { ok: false, error: "Retry cost must be a whole percentage from 0 to 100." };
  }
  return { ok: true, settings: { mode: o.mode, maxRetries, retryCostPercent } };
}

export type RemixEstimate = {
  mode: RetryBillingMode;
  maxRetries: number;
  /** Cost of one attempt. */
  baseCredits: number;
  /** Credits of one automatic retry (0 when retries are free). */
  retryCredits: number;
  /** Reserved up front; never exceeded. */
  reservedCredits: number;
  /** Charged when the first attempt passes. */
  minimumCredits: number;
};

/** What a job reserves and may charge under the current retry rules. */
export function estimateRemixCredits(baseCredits: number, settings: RetryBillingSettings): RemixEstimate {
  const base = Math.max(0, Math.floor(baseCredits));
  const retryCredits =
    settings.mode === "free"
      ? 0
      : settings.mode === "per_attempt"
        ? Math.ceil((base * settings.retryCostPercent) / 100)
        : base;

  return {
    mode: settings.mode,
    maxRetries: settings.maxRetries,
    baseCredits: base,
    retryCredits,
    reservedCredits: base + retryCredits * settings.maxRetries,
    minimumCredits: base,
  };
}

/**
 * A Premium video that Kling made because Seedance refused the face (falVideoGenerator.ts) is the
 * Standard model's work, so it is charged the Standard price for the same length, resolution and
 * reference video (Charles 2026-11-18: "So the system will correct for the fall back"). Never more
 * than was reserved; an unpriced Standard row (0 or none) leaves the Premium price as it was.
 */
export function fallbackCreditsToKeep(keep: number, standardCredits: number | null | undefined): number {
  if (standardCredits == null || !Number.isFinite(standardCredits) || standardCredits <= 0) return keep;
  return Math.min(keep, Math.ceil(standardCredits));
}

/** Credits actually kept for a job that used `retriesUsed` automatic retries. */
export function creditsToKeep(estimate: RemixEstimate, retriesUsed: number): number {
  const used = Math.min(Math.max(0, Math.floor(retriesUsed)), estimate.maxRetries);
  return Math.min(estimate.reservedCredits, estimate.baseCredits + estimate.retryCredits * used);
}
