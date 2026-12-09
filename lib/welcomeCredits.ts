import { supabaseAdmin } from "@/lib/supabaseServer";

/**
 * Signup welcome credits.
 *
 * The grant itself lives in Postgres: grant_signup_welcome_credits(), fired by
 * an `after insert` trigger on auth.users, so it covers every signup path
 * without the client being involved.
 *
 * The login-time fallback below calls that same function rather than
 * re-implementing it. The function claims the grant and credits the account in
 * one transaction; doing those as two separate requests from here meant a
 * failure between them left an account marked as granted with nothing in it,
 * and every later retry then skipped it.
 */

export const SIGNUP_WELCOME_CREDITS_KEY = "signup_welcome_credits";
// 50 before the repricing (lib/creditScale.ts): 270 is the same value in the new, smaller credits.
export const DEFAULT_SIGNUP_WELCOME_CREDITS = 270;
export const SIGNUP_BONUS_ACTION = "signup_bonus";
export const SIGNUP_WELCOME_EXPIRY_DAYS_KEY = "signup_welcome_credits_expiry_days";

/** Welcome credits are use-it-or-lose-it. Default window, in days. */
export const DEFAULT_WELCOME_CREDITS_EXPIRY_DAYS = 14;

/**
 * How new an account has to be for the fallback to grant it credits.
 *
 * The fallback runs on every login, so without this it would hand welcome
 * credits to every account that predates the feature. The trigger needs no
 * such limit — it only ever sees brand-new rows.
 */
export const WELCOME_GRANT_MAX_ACCOUNT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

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

    const { data: grantedCredits, error } = await supabaseAdmin.rpc(
      "grant_signup_welcome_credits",
      { p_user_id: userId },
    );
    if (error) throw error;

    // The function returns 0 when the account was already granted — here, most
    // likely by the trigger winning a race with this call.
    const amount = Number(grantedCredits) || 0;
    if (amount <= 0) {
      return { granted: false, credits, reason: "already_granted" };
    }

    return { granted: true, credits: amount, reason: "granted" };
  } catch (error) {
    console.error("[welcome-credits] grant failed", error);
    return { granted: false, credits: 0, reason: "error" };
  }
}
