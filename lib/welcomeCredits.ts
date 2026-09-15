import { supabaseAdmin } from "@/lib/supabaseServer";
import { buildCreditUpdate, getCreditBuckets } from "@/lib/creditBuckets";
import { CREDIT_EXPIRY_DAYS, newCreditExpiry } from "@/lib/creditExpiry";
import { createNotification } from "@/lib/notifications";

/**
 * Signup welcome credits.
 *
 * The authoritative grant happens in Postgres — an `after insert` trigger on
 * auth.users (supabase/migrations/20260914_signup_welcome_credits.sql) — so it
 * covers every signup path without the client being involved.
 *
 * Everything here is the fallback for an environment where that migration has
 * not been applied yet, plus the read/write helpers the superadmin screen uses.
 * Both paths claim the same row in credit_transactions, and the partial unique
 * index on (user_id) where action = 'signup_bonus' means only one of them can
 * ever win.
 */

export const SIGNUP_WELCOME_CREDITS_KEY = "signup_welcome_credits";
export const DEFAULT_SIGNUP_WELCOME_CREDITS = 50;
export const SIGNUP_BONUS_ACTION = "signup_bonus";
export const SIGNUP_WELCOME_EXPIRY_DAYS_KEY = "signup_welcome_credits_expiry_days";

/** Welcome credits are use-it-or-lose-it. Default window, in days. */
export const DEFAULT_WELCOME_CREDITS_EXPIRY_DAYS = CREDIT_EXPIRY_DAYS;

/**
 * How new an account has to be for the fallback to grant it credits.
 *
 * Without this, shipping the feature to an environment that never ran the
 * migration would hand free credits to the entire existing user base the next
 * time each of them logged in. The trigger has no such limit — it only ever
 * sees brand-new rows.
 */
export const WELCOME_GRANT_MAX_ACCOUNT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const UNIQUE_VIOLATION = "23505";

export type WelcomeGrantResult = {
  granted: boolean;
  credits: number;
  reason:
    | "granted"
    | "disabled"
    | "already_granted"
    | "account_too_old"
    | "unknown_user"
    | "error";
  balance?: number;
  expiresAt?: string;
};

/**
 * The configured welcome amount. Falls back to the default when the setting —
 * or the whole platform_settings table — is missing. 0 disables the grant.
 */
export async function getSignupWelcomeCredits(): Promise<number> {
  try {
    const { data, error } = await supabaseAdmin
      .from("platform_settings")
      .select("value_number")
      .eq("key", SIGNUP_WELCOME_CREDITS_KEY)
      .maybeSingle();

    if (error || !data) return DEFAULT_SIGNUP_WELCOME_CREDITS;

    const value = Math.floor(Number(data.value_number));
    if (!Number.isFinite(value) || value < 0) {
      return DEFAULT_SIGNUP_WELCOME_CREDITS;
    }
    return value;
  } catch {
    return DEFAULT_SIGNUP_WELCOME_CREDITS;
  }
}

/**
 * How long a welcome grant stays spendable. Mirrors
 * kaizora_signup_welcome_credits_expiry_days() in the database.
 */
export async function getWelcomeCreditsExpiryDays(): Promise<number> {
  try {
    const { data, error } = await supabaseAdmin
      .from("platform_settings")
      .select("value_number")
      .eq("key", SIGNUP_WELCOME_EXPIRY_DAYS_KEY)
      .maybeSingle();

    if (error || !data) return DEFAULT_WELCOME_CREDITS_EXPIRY_DAYS;

    const value = Math.floor(Number(data.value_number));
    if (!Number.isFinite(value) || value < 1) {
      return DEFAULT_WELCOME_CREDITS_EXPIRY_DAYS;
    }
    return value;
  } catch {
    return DEFAULT_WELCOME_CREDITS_EXPIRY_DAYS;
  }
}

/** True once this account has been given its welcome credits. */
export async function hasWelcomeCredits(userId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("credit_transactions")
    .select("id")
    .eq("user_id", userId)
    .eq("action", SIGNUP_BONUS_ACTION)
    .maybeSingle();

  return Boolean(data);
}

/**
 * Grant the welcome credits to one user, at most once, ever.
 *
 * Safe to call on every login — an account that already has its credits, or an
 * account old enough to predate the feature, is left untouched.
 */
export async function grantWelcomeCredits(
  userId: string,
): Promise<WelcomeGrantResult> {
  try {
    const credits = await getSignupWelcomeCredits();
    if (credits <= 0) {
      return { granted: false, credits: 0, reason: "disabled" };
    }

    const expiryDays = await getWelcomeCreditsExpiryDays();

    if (await hasWelcomeCredits(userId)) {
      return { granted: false, credits, reason: "already_granted" };
    }

    const { data: userData } = await supabaseAdmin.auth.admin.getUserById(userId);
    const authUser = userData?.user;
    if (!authUser) {
      return { granted: false, credits, reason: "unknown_user" };
    }

    const createdAt = new Date(authUser.created_at).getTime();
    if (
      Number.isFinite(createdAt) &&
      Date.now() - createdAt > WELCOME_GRANT_MAX_ACCOUNT_AGE_MS
    ) {
      return { granted: false, credits, reason: "account_too_old" };
    }

    // Claim the grant before moving any credits. If the insert loses the race
    // against the DB trigger (or a second tab), the unique index rejects it and
    // we leave the balance alone.
    const { error: claimError } = await supabaseAdmin
      .from("credit_transactions")
      .insert({
        user_id: userId,
        amount: credits,
        type: "bonus",
        action: SIGNUP_BONUS_ACTION,
        description: `Welcome credits — ${credits} free credits, valid for ${expiryDays} days`,
      });

    if (claimError) {
      if (claimError.code === UNIQUE_VIOLATION) {
        return { granted: false, credits, reason: "already_granted" };
      }
      throw claimError;
    }

    const { data: existing } = await supabaseAdmin
      .from("user_credits")
      .select(
        "balance, subscription_credits, purchased_credits, bonus_credits, bonus_expires_at",
      )
      .eq("user_id", userId)
      .maybeSingle();

    const buckets = getCreditBuckets(existing);
    // Welcome credits live in their own bucket so they can carry an expiry the
    // other two do not. `total_purchased` is left untouched — a free grant is
    // not revenue.
    const expiresAt = newCreditExpiry(expiryDays);
    const update = buildCreditUpdate(
      buckets.subscriptionCredits,
      buckets.purchasedCredits,
      buckets.bonusCredits + credits,
      expiresAt,
    );

    if (existing) {
      const { error } = await supabaseAdmin
        .from("user_credits")
        .update(update)
        .eq("user_id", userId);
      if (error) throw error;
    } else {
      const { error } = await supabaseAdmin.from("user_credits").insert({
        user_id: userId,
        ...update,
        total_purchased: 0,
        total_spent: 0,
      });
      if (error) throw error;
    }

    createNotification({
      user_id: userId,
      type: "welcome_credits",
      title: "Welcome to KAIZORA",
      body: `${credits.toLocaleString()} free credits have been added to your account — use them within ${expiryDays} days`,
      link: "/credits",
      metadata: { credits, expiresAt },
    });

    return {
      granted: true,
      credits,
      reason: "granted",
      balance: update.balance,
      expiresAt,
    };
  } catch (error) {
    console.error("[welcome-credits] grant failed", error);
    return { granted: false, credits: 0, reason: "error" };
  }
}
