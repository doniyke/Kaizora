"use client";

import { supabase } from "@/lib/supabaseClient";

type SupabaseLikeError = {
  status?: number;
  code?: string;
  name?: string;
  message?: string;
};

const AUTH_FAILURE_PATTERNS = [
  "jwt",
  "forbidden",
  "unauthorized",
  "session",
  "refresh token",
  "auth",
];

function isNetworkFailure(error: SupabaseLikeError): boolean {
  if (error.name === "AuthRetryableFetchError" || error.status === 0) return true;
  const message = (error.message || "").toLowerCase();
  return ["failed to fetch", "fetch failed", "network", "timeout", "timed out", "load failed"].some((p) => message.includes(p));
}

export function isClientAuthFailure(error: SupabaseLikeError | null | undefined) {
  if (!error) return false;
  // No session at all is a signed-out visitor, not an expired session: getUser() reports it as
  // AuthSessionMissingError (status 400), which the "session"/"auth" patterns below matched, so the
  // site-wide ban check (BanGuard) sent every guest from any page to "Your session expired" (found
  // 2026-11-18 opening /marketplace signed out). A real expiry fails on its refresh token instead.
  if (error.name === "AuthSessionMissingError" || /auth session missing/i.test(error.message || "")) return false;
  if (error.status === 401 || error.status === 403) return true;
  // A slow or dropped connection is not an expired session: never sign the user out for it.
  // (Supabase names it AuthRetryableFetchError, which the "auth" pattern below would match.)
  if (isNetworkFailure(error)) return false;

  const haystack = `${error.code || ""} ${error.name || ""} ${error.message || ""}`
    .toLowerCase()
    .trim();

  return AUTH_FAILURE_PATTERNS.some((pattern) => haystack.includes(pattern));
}

export async function handleClientAuthFailure(
  error: SupabaseLikeError | null | undefined,
  redirectTo = "/login?error=session-expired",
) {
  if (!isClientAuthFailure(error)) return false;

  try {
    await supabase.auth.signOut();
  } catch {}

  if (typeof window !== "undefined" && window.location.pathname !== "/login") {
    window.location.href = redirectTo;
  }

  return true;
}
