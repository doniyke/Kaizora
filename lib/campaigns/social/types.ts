// What every social platform module provides: connect an account, keep its
// token fresh, and publish one approved file.

import type { Platform } from "@/lib/campaigns/catalog";
import { appUrl } from "@/lib/campaigns/data";

export interface SocialCredentials {
  access_token: string;
  refresh_token?: string | null;
  /** Unix ms. */
  expires_at?: number | null;
  refresh_expires_at?: number | null;
  scope?: string | null;
}

export interface ConnectedAccount {
  external_id: string;
  account_name: string;
  avatar_url: string | null;
  credentials: SocialCredentials;
}

export interface PublishInput {
  /** A signed URL the platform (or we) can read the original from. */
  mediaUrl: string;
  storagePath: string;
  modality: "video" | "image";
  mimeType: string;
  sizeBytes: number;
  caption: string;
  title: string | null;
  /** The deliverable format, e.g. instagram_story publishes as a Story. */
  format: string;
  /** Left by an earlier attempt that was still processing on the platform's side. */
  resumeId: string | null;
}

export interface PublishResult {
  externalId: string;
  permalink: string | null;
  /** Set when the platform only allowed a private post. */
  visibilityNote: string | null;
}

/** How a post is doing, as far as the account's permissions let the platform say (null: not available). */
export interface PostMetrics {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
}

export interface SocialProvider {
  platform: Platform;
  label: string;
  configured(): boolean;
  /** What this platform can publish through its API. */
  supports(modality: "video" | "image" | "audio", format: string): boolean;
  authorizeUrl(state: string): string;
  exchangeCode(code: string): Promise<ConnectedAccount>;
  /** New credentials when the token is close to expiring; null when it's fine. */
  refresh(credentials: SocialCredentials): Promise<SocialCredentials | null>;
  publish(credentials: SocialCredentials, account: { external_id: string; account_name: string }, input: PublishInput): Promise<PublishResult>;
  /** Read a published post's numbers back (Enterprise: creative performance feedback). */
  metrics?(credentials: SocialCredentials, externalId: string): Promise<PostMetrics>;
}

export function metricNumber(value: unknown): number | null {
  const n = Number(value);
  return value === undefined || value === null || !Number.isFinite(n) ? null : n;
}

/** The platform is still processing; the job tries again later and resumes from `resumeId`. */
export class StillProcessingError extends Error {
  constructor(readonly resumeId: string, message = "The platform is still processing the upload.") {
    super(message);
    this.name = "StillProcessingError";
  }
}

/** The account's access is gone (revoked, expired refresh token). Reconnect, don't retry. */
export class SocialAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SocialAuthError";
  }
}

/** The platform refused this post for a reason a retry won't fix. */
export class SocialRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SocialRejectedError";
  }
}

export function socialRedirectUri(platform: Platform): string {
  return `${appUrl()}/api/social/${platform}/callback`;
}

/** fetch → JSON, with the platform's error message when it fails. */
export async function fetchJson<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 60_000) });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  if (!response.ok) {
    const error = body as { error?: { message?: string; code?: string | number } | string; error_description?: string; message?: string };
    const message =
      (typeof error?.error === "object" ? error.error?.message : null) ??
      error?.error_description ??
      (typeof error?.error === "string" ? error.error : null) ??
      error?.message ??
      `HTTP ${response.status}`;
    if (response.status === 401) throw new SocialAuthError(String(message));
    if (response.status === 400 || response.status === 403 || response.status === 422) throw new SocialRejectedError(String(message));
    throw new Error(String(message));
  }
  return body as T;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
