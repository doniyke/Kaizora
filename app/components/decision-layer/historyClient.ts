import { supabase } from "@/lib/supabaseClient";

/**
 * Fetch a history endpoint with the caller's Supabase access token attached.
 *
 * History is per-creator, so every request is authenticated — an unsigned call
 * is reported as such rather than rendering an empty history, which would read
 * as "you have never evaluated anything".
 */
export async function historyFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    throw new Error("Sign in to see your evaluation history.");
  }

  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      Authorization: `Bearer ${session.access_token}`,
    },
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload?.error || "Something went wrong loading history.");
  }

  return payload as T;
}

/** "12 Mar 2026, 14:08" — short enough for a card, exact enough to compare by. */
export function formatEntryDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown date";

  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const MEDIA_FILTERS = [
  { value: "", label: "All" },
  { value: "image", label: "Image" },
  { value: "video", label: "Video" },
  { value: "audio", label: "Audio" },
  { value: "text", label: "Text" },
] as const;

/** The verdict's name, the same on the results, the history and the start screen. */
export const DECISION_LABELS: Record<string, string> = {
  yes: "Ready",
  "not-yet": "Almost there",
  no: "Not yet",
};

/** Whatever was thrown, said in a sentence a creator can act on. */
export function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Something went wrong loading history.";
}
