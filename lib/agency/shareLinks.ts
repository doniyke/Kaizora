// Private client links: the token in the URL, the optional password, and
// whether a link still works.
//
// A link's token is never stored in the clear — only its SHA-256 (to find
// the link from the URL) and an encrypted copy for the owner. Passwords are
// scrypt-hashed with a per-link salt.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,64}$/;

export function generateShareToken(): { token: string; hash: string } {
  const token = randomBytes(24).toString("base64url");
  return { token, hash: hashShareToken(token) };
}

export function hashShareToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function looksLikeShareToken(value: string | null | undefined): value is string {
  return Boolean(value && TOKEN_PATTERN.test(value));
}

const SCRYPT = { N: 16384, r: 8, p: 1 } as const;
const KEY_LENGTH = 32;

export function hashSharePassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEY_LENGTH, SCRYPT);
  return `scrypt:${salt.toString("base64url")}:${hash.toString("base64url")}`;
}

export function verifySharePassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return true;
  const [scheme, salt, hash] = stored.split(":");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const given = scryptSync(password, Buffer.from(salt, "base64url"), expected.length, SCRYPT);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export type ShareLinkState = "active" | "revoked" | "expired";

export function shareLinkState(
  link: { revoked_at: string | null; expires_at: string | null },
  now: number = Date.now(),
): ShareLinkState {
  if (link.revoked_at) return "revoked";
  if (link.expires_at && new Date(link.expires_at).getTime() <= now) return "expired";
  return "active";
}

/** Expiry choices offered when a link is made; null means it doesn't expire. */
export const SHARE_EXPIRY_DAYS = [7, 30, 90, null] as const;

export function expiryFromDays(days: number | null, now: number = Date.now()): string | null {
  if (days == null) return null;
  return new Date(now + days * 86_400_000).toISOString();
}

/**
 * A small sliding-window limiter for password attempts, per link and
 * visitor. Only wrong passwords are recorded, so someone who knows the
 * password can open and download as often as they like.
 * In-memory is enough for one app server; it resets on deploy.
 */
export function createAttemptLimiter(maxAttempts: number, windowMs: number) {
  const attempts = new Map<string, number[]>();
  const recent = (key: string, now: number) => (attempts.get(key) ?? []).filter((at) => now - at < windowMs);
  const record = (key: string, now: number = Date.now()) => {
    const kept = recent(key, now);
    kept.push(now);
    attempts.set(key, kept);
  };
  const blocked = (key: string, now: number = Date.now()) => recent(key, now).length >= maxAttempts;
  return {
    blocked,
    record,
    /** Check and record in one step. */
    allow(key: string, now: number = Date.now()): boolean {
      if (blocked(key, now)) return false;
      record(key, now);
      return true;
    },
  };
}
