// Browser helpers for the agency pages: authenticated JSON calls to
// /api/agency/*, the same bearer-token pattern the rest of the app uses.

import { supabase } from "@/lib/supabaseClient";
import { forgetWorkspaceOn, workspaceHeaders } from "@/lib/enterprise/workspaceClient";

export class AgencyRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "AgencyRequestError";
  }
}

export async function accessToken(): Promise<string | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}

export async function agencyFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await accessToken();
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      // The Enterprise workspace being worked in (checked by the server on every request).
      ...workspaceHeaders(),
      ...init.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    forgetWorkspaceOn(body.code);
    throw new AgencyRequestError(
      body.error || `Request failed (${response.status})`,
      response.status,
      body.code,
    );
  }
  return body as T;
}

export function postJson<T>(path: string, body: unknown, method = "POST"): Promise<T> {
  return agencyFetch<T>(path, { method, body: JSON.stringify(body) });
}
