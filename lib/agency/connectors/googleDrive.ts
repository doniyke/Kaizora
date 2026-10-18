// Google Drive: OAuth with offline access, files chosen in Google's Picker,
// streamed downloads.
//
// The connection asks only for the drive.file scope, which lets KAIZORA read
// the files the client picks and nothing else in their Drive. Google rates it
// "non-sensitive": the app needs basic verification only, not the restricted-
// scope review and security assessment that reading a whole Drive would.
// Picking happens in the browser (see app/agency/import/googlePicker.ts) with
// a short-lived token from /api/agency/connectors/google/picker-token.
//
// Needs GOOGLE_DRIVE_CLIENT_ID / GOOGLE_DRIVE_CLIENT_SECRET (OAuth web client,
// callback /api/agency/connectors/google/callback), GOOGLE_PICKER_API_KEY (a
// browser key for the Picker API) and GOOGLE_DRIVE_APP_ID (the Cloud project
// number) — all from the same Google Cloud project.

import { Readable } from "node:stream";
import { isGoogleWorkspaceFile, normalizePickedFiles } from "@/lib/agency/connectors/pickedFiles";
import {
  ConnectorAuthError,
  oauthRedirectUri,
  type ConnectorClient,
  type RemoteFile,
} from "@/lib/agency/connectors/types";

const SCOPES = ["https://www.googleapis.com/auth/drive.file", "openid", "email"];

function appCredentials() {
  const id = process.env.GOOGLE_DRIVE_CLIENT_ID;
  const secret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
  if (!id || !secret) throw new Error("Google Drive is not configured (GOOGLE_DRIVE_CLIENT_ID / GOOGLE_DRIVE_CLIENT_SECRET).");
  return { id, secret };
}

export function googleDriveConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_DRIVE_CLIENT_ID &&
      process.env.GOOGLE_DRIVE_CLIENT_SECRET &&
      process.env.GOOGLE_PICKER_API_KEY &&
      process.env.GOOGLE_DRIVE_APP_ID,
  );
}

/** What the browser needs, besides a token, to open the Picker for this app. */
export function googlePickerConfig() {
  return {
    developerKey: process.env.GOOGLE_PICKER_API_KEY ?? "",
    appId: process.env.GOOGLE_DRIVE_APP_ID ?? "",
  };
}

export function googleAuthorizeUrl(state: string): string {
  const { id } = appCredentials();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", id);
  url.searchParams.set("redirect_uri", oauthRedirectUri("google_drive"));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  // Without consent Google only returns a refresh token the first time.
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  return url.toString();
}

async function tokenRequest(params: Record<string, string>) {
  const { id, secret } = appCredentials();
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, client_id: id, client_secret: secret }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body.error_description || body.error || response.statusText;
    if (body.error === "invalid_grant" || response.status === 401) {
      throw new ConnectorAuthError(`Google Drive: ${message}`);
    }
    throw new Error(`Google token request failed: ${message}`);
  }
  return body as { access_token: string; refresh_token?: string; expires_in?: number };
}

export async function exchangeGoogleCode(code: string) {
  const tokens = await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: oauthRedirectUri("google_drive"),
  });
  if (!tokens.refresh_token) throw new Error("Google did not return a refresh token.");

  const profile = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  }).then((response) => (response.ok ? response.json() : null));

  return {
    refreshToken: tokens.refresh_token,
    email: (profile?.email as string | undefined) ?? "Google Drive account",
  };
}

/** A short-lived access token for the browser's Picker, from the stored refresh token. */
export async function googleAccessToken(refreshToken: string): Promise<{ accessToken: string; expiresIn: number }> {
  const fresh = await tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
  return { accessToken: fresh.access_token, expiresIn: fresh.expires_in ?? 3600 };
}

export function googleDriveConnector(credentials: { refreshToken: string }): ConnectorClient {
  let accessToken: string | null = null;
  let expiresAt = 0;

  const token = async () => {
    if (accessToken && Date.now() < expiresAt - 60_000) return accessToken;
    const fresh = await googleAccessToken(credentials.refreshToken);
    accessToken = fresh.accessToken;
    expiresAt = Date.now() + fresh.expiresIn * 1000;
    return accessToken;
  };

  return {
    // The import carries the files the client picked; there is no folder to
    // walk, because drive.file doesn't grant a folder's contents.
    async *list(sourceConfig) {
      const folderPath = typeof sourceConfig.folder_path === "string" ? sourceConfig.folder_path : "";
      for (const picked of normalizePickedFiles(sourceConfig.files)) {
        const file: RemoteFile = {
          ref: picked.id,
          name: picked.name,
          folderPath,
          size: picked.sizeBytes,
          mimeType: picked.mimeType,
          ...(isGoogleWorkspaceFile(picked.mimeType)
            ? { skipReason: "Google Docs, Sheets and Slides aren't imported" }
            : {}),
        };
        yield file;
      }
    },

    async open(file) {
      const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.ref)}`);
      url.searchParams.set("alt", "media");
      url.searchParams.set("supportsAllDrives", "true");
      const response = await fetch(url, { headers: { Authorization: `Bearer ${await token()}` } });
      if (response.status === 401) {
        throw new ConnectorAuthError("Google Drive access was revoked. Reconnect Google Drive.");
      }
      if (!response.ok || !response.body) {
        throw new Error(`Google Drive download failed (${response.status}) for ${file.name}`);
      }
      const length = Number(response.headers.get("content-length"));
      return {
        stream: Readable.fromWeb(response.body as import("node:stream/web").ReadableStream),
        size: Number.isFinite(length) && length > 0 ? length : file.size,
        mimeType: file.mimeType,
      };
    },
  };
}
