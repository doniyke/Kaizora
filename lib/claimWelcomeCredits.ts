import { supabase } from "@/lib/supabaseClient";

/**
 * Ask the server to make sure this account has its signup welcome credits.
 *
 * The database trigger grants them at signup, so this normally finds nothing to
 * do. It exists so the feature still works in an environment where that
 * migration has not been applied. Best-effort and idempotent — never block a
 * login on it.
 */
export async function claimWelcomeCredits() {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;

  if (!token) return;

  try {
    await fetch("/api/credits/welcome", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    // Best-effort only.
  }
}
