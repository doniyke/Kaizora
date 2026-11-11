import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  DEFAULT_RETRY_BILLING,
  RETRY_BILLING_KEYS,
  normalizeRetryBilling,
  type RetryBillingSettings,
} from "@/lib/remix/billingRules";

/** Current retry billing rules; defaults when the settings rows are missing. */
export async function loadRetryBilling(): Promise<RetryBillingSettings & { updatedAt: string | null; isDefault: boolean }> {
  const { data, error } = await supabaseAdmin
    .from("platform_settings")
    .select("key, value_number, value_text, updated_at")
    .in("key", Object.values(RETRY_BILLING_KEYS));

  if (error || !data || data.length === 0) {
    return { ...DEFAULT_RETRY_BILLING, updatedAt: null, isDefault: true };
  }
  const updatedAt = data
    .map((r) => r.updated_at as string | null)
    .filter(Boolean)
    .sort()
    .pop() ?? null;
  return { ...normalizeRetryBilling(data), updatedAt, isDefault: false };
}

export async function saveRetryBilling(settings: RetryBillingSettings): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from("platform_settings").upsert(
    [
      { key: RETRY_BILLING_KEYS.mode, value_text: settings.mode, value_number: null, updated_at: now },
      { key: RETRY_BILLING_KEYS.maxRetries, value_number: settings.maxRetries, value_text: null, updated_at: now },
      { key: RETRY_BILLING_KEYS.retryCostPercent, value_number: settings.retryCostPercent, value_text: null, updated_at: now },
    ],
    { onConflict: "key" },
  );
  if (error) throw new Error(error.message);
}
