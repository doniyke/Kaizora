"use client";

import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseClient";
import { profileFromUser } from "@/lib/profileRules";

/**
 * Makes sure the signed-in account has its profile row (lib/profileRules.ts). Called on every page (the
 * site's account hook) and before an asset is saved, so an account that signed in by its confirmation
 * link, or any other way that skipped the sign-in paths, gets one. Never changes a profile that exists.
 */
export async function ensureProfile(user: User): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await supabase.from("profiles").select("id").eq("id", user.id).maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (data) return { ok: true };
  const { error: insertError } = await supabase
    .from("profiles")
    .upsert(profileFromUser(user), { onConflict: "id", ignoreDuplicates: true });
  if (insertError) {
    console.error("[profile] could not create the missing profile", { userId: user.id, message: insertError.message });
    return { ok: false, error: insertError.message };
  }
  return { ok: true };
}
