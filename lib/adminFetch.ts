"use client";

import { supabase } from "@/lib/supabaseClient";

/** fetch for /api/admin routes: sends the signed-in user's token, which the routes check. */
export async function adminFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  const token = data.session?.access_token;
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
