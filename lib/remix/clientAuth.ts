"use client";

import { supabase } from "@/lib/supabaseClient";
import { workspaceHeaders } from "@/lib/enterprise/workspaceClient";

/**
 * JSON headers carrying the signed-in user's access token. Remix API routes
 * resolve the user from this token, never from the request body.
 */
export async function authJsonHeaders(): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return {
    "Content-Type": "application/json",
    ...(session?.access_token
      ? { Authorization: `Bearer ${session.access_token}` }
      : {}),
    // Working in an Enterprise workspace: the Studio acts for it (its projects, its credits).
    ...workspaceHeaders(),
  };
}
