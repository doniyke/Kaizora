"use client";

import { authJsonHeaders } from "@/lib/remix/clientAuth";

/** An API error that keeps the response body (e.g. blueprint conflicts). */
export class RemixApiError extends Error {
  status: number;
  data: Record<string, unknown> | null;
  constructor(status: number, message: string, data: Record<string, unknown> | null) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** Calls a Remix API route as the signed-in user and returns the JSON body. */
export async function remixFetch<T = Record<string, unknown>>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: await authJsonHeaders(),
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  });
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || data?.success === false) {
    throw new RemixApiError(
      res.status,
      (typeof data?.error === "string" && data.error) || `Request failed (${res.status})`,
      data,
    );
  }
  return data as T;
}
