"use client";

import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseClient";
import { SUPERADMIN_EMAIL } from "@/lib/superadmin";
import { setBetaEmailCookie } from "@/lib/betaAccess";
import { claimWelcomeCredits } from "@/lib/claimWelcomeCredits";

export type SignInOutcome =
  /** Signed out again (a suspended account), or the profile could not be finished. */
  | { error: string }
  /** Signed in. `go` is where the account has to go first (admin, or to finish its profile); null = carry on. */
  | { go: string | null };

/**
 * What happens right after an email and password sign-in, on the login page and in the sign-in
 * pop-up alike: a suspended account is signed out, the site learns who is signed in (the cookie the
 * proxy reads), the welcome credits are made sure of, and a profile without a date of birth is
 * finished from the sign-up details or sent to complete it.
 */
export async function finishSignIn(session: Session): Promise<SignInOutcome> {
  const user = session.user;
  const { data: profile } = await supabase
    .from("profiles")
    .select("id, date_of_birth, is_banned")
    .eq("id", user.id)
    .single();

  if (profile?.is_banned) {
    await supabase.auth.signOut();
    return { error: "Your account has been suspended. Contact support for help." };
  }

  setBetaEmailCookie(user.email);
  // Safety net for the signup welcome credits — a no-op once the DB trigger has already granted them.
  void claimWelcomeCredits();

  if (user.email === SUPERADMIN_EMAIL) return { go: "/superadmin" };

  if (!profile?.id || !profile.date_of_birth) {
    const metadataDob = user.user_metadata?.date_of_birth;
    if (!metadataDob) return { go: "/complete-profile" };
    const { error } = await supabase.from("profiles").upsert(
      {
        id: user.id,
        date_of_birth: metadataDob,
        display_name: user.user_metadata?.full_name || user.email,
        avatar_url: user.user_metadata?.avatar_url || "",
        bio: user.user_metadata?.bio || null,
        twitter_url: user.user_metadata?.twitter_url || null,
        linkedin_url: user.user_metadata?.linkedin_url || null,
        website_url: user.user_metadata?.website_url || null,
        role: "user",
      },
      { onConflict: "id" },
    );
    if (error) return { error: error.message || "We could not finish setting up your profile." };
  }

  return { go: null };
}
