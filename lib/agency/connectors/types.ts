import type { Readable } from "node:stream";

/** One file in a remote folder, as the connector listed it. */
export interface RemoteFile {
  /** Provider id/key used to open the file later. */
  ref: string;
  name: string;
  /** Folder path relative to the folder being imported. */
  folderPath: string;
  size: number | null;
  mimeType: string | null;
  /** Set when the file is listed but can't be imported (e.g. a Google Doc). */
  skipReason?: string;
}

export interface RemoteStream {
  stream: Readable;
  size: number | null;
  mimeType: string | null;
}

export interface ConnectorClient {
  list(sourceConfig: Record<string, unknown>): AsyncGenerator<RemoteFile>;
  open(file: RemoteFile): Promise<RemoteStream>;
}

export type ConnectorProvider = "google_drive" | "dropbox" | "s3" | "figma";

export interface ConnectorRow {
  id: string;
  owner_id: string;
  provider: ConnectorProvider;
  label: string;
  credentials_encrypted: string;
  config: Record<string, unknown>;
  status: string;
}

/** Thrown when the stored credentials no longer work (revoked, expired, wrong keys). */
export class ConnectorAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConnectorAuthError";
  }
}

export function appBaseUrl(): string {
  const url =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.APP_URL ||
    "http://localhost:3000";
  return url.replace(/\/$/, "");
}

export function oauthRedirectUri(provider: "google_drive" | "dropbox"): string {
  return `${appBaseUrl()}/api/agency/connectors/${provider === "google_drive" ? "google" : "dropbox"}/callback`;
}
