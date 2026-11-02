// Signed OAuth state for the Google Drive and Dropbox connectors.
//
// The app authenticates API calls with a bearer token, which a browser
// redirect to Google or Dropbox and back cannot carry. So the start route —
// called with the bearer token — signs who is connecting into `state`, and
// the callback trusts the signature instead of a session.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Storage connectors, and the social accounts campaigns post through. */
export type OAuthProvider = "google_drive" | "dropbox" | "instagram" | "tiktok" | "youtube";

export interface OAuthStatePayload {
  uid: string;
  provider: OAuthProvider;
  /** Unix ms after which the state is refused. */
  exp: number;
  nonce: string;
}

const STATE_TTL_MS = 10 * 60 * 1000;

function sign(body: string, key: Buffer): string {
  return createHmac("sha256", key).update(body).digest("base64url");
}

export function createOAuthState(
  uid: string,
  provider: OAuthProvider,
  key: Buffer,
  now: number = Date.now(),
): string {
  const payload: OAuthStatePayload = {
    uid,
    provider,
    exp: now + STATE_TTL_MS,
    nonce: randomBytes(12).toString("base64url"),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, key)}`;
}

export function verifyOAuthState(
  state: string | null | undefined,
  expectedProvider: OAuthProvider,
  key: Buffer,
  now: number = Date.now(),
): OAuthStatePayload | null {
  if (!state) return null;
  const [body, signature] = state.split(".");
  if (!body || !signature) return null;

  const expected = Buffer.from(sign(body, key));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as OAuthStatePayload;
    if (payload.provider !== expectedProvider) return null;
    if (typeof payload.exp !== "number" || payload.exp < now) return null;
    if (typeof payload.uid !== "string" || !payload.uid) return null;
    return payload;
  } catch {
    return null;
  }
}
