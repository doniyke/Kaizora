// Dropbox: OAuth with offline access (a refresh token), recursive folder
// listing, and streamed downloads.
//
// Needs DROPBOX_APP_KEY and DROPBOX_APP_SECRET, and the callback URL
// (/api/agency/connectors/dropbox/callback) registered on the Dropbox app.

import { Readable } from "node:stream";
import { baseNameOf, folderPathOf } from "@/lib/agency/media";
import {
  ConnectorAuthError,
  oauthRedirectUri,
  type ConnectorClient,
  type RemoteFile,
} from "@/lib/agency/connectors/types";

const TOKEN_URL = "https://api.dropboxapi.com/oauth2/token";

function appCredentials() {
  const key = process.env.DROPBOX_APP_KEY;
  const secret = process.env.DROPBOX_APP_SECRET;
  if (!key || !secret) throw new Error("Dropbox is not configured (DROPBOX_APP_KEY / DROPBOX_APP_SECRET).");
  return { key, secret };
}

export function dropboxConfigured(): boolean {
  return Boolean(process.env.DROPBOX_APP_KEY && process.env.DROPBOX_APP_SECRET);
}

export function dropboxAuthorizeUrl(state: string): string {
  const { key } = appCredentials();
  const url = new URL("https://www.dropbox.com/oauth2/authorize");
  url.searchParams.set("client_id", key);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("token_access_type", "offline");
  url.searchParams.set("redirect_uri", oauthRedirectUri("dropbox"));
  url.searchParams.set("state", state);
  return url.toString();
}

async function tokenRequest(params: Record<string, string>) {
  const { key, secret } = appCredentials();
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, client_id: key, client_secret: secret }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body.error_description || body.error || response.statusText;
    if (response.status === 400 || response.status === 401) throw new ConnectorAuthError(`Dropbox: ${message}`);
    throw new Error(`Dropbox token request failed: ${message}`);
  }
  return body as { access_token: string; refresh_token?: string; expires_in?: number; account_id?: string };
}

export async function exchangeDropboxCode(code: string) {
  const tokens = await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: oauthRedirectUri("dropbox"),
  });
  if (!tokens.refresh_token) throw new Error("Dropbox did not return a refresh token.");

  const account = await fetch("https://api.dropboxapi.com/2/users/get_current_account", {
    method: "POST",
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  }).then((response) => (response.ok ? response.json() : null));

  return {
    refreshToken: tokens.refresh_token,
    accountId: tokens.account_id ?? null,
    email: (account?.email as string | undefined) ?? "Dropbox account",
  };
}

interface DropboxEntry {
  ".tag": "file" | "folder" | "deleted";
  id: string;
  name: string;
  path_display?: string;
  path_lower?: string;
  size?: number;
}

export function dropboxConnector(credentials: { refreshToken: string }): ConnectorClient {
  let accessToken: string | null = null;
  let expiresAt = 0;

  const token = async () => {
    if (accessToken && Date.now() < expiresAt - 60_000) return accessToken;
    const fresh = await tokenRequest({ grant_type: "refresh_token", refresh_token: credentials.refreshToken });
    accessToken = fresh.access_token;
    expiresAt = Date.now() + (fresh.expires_in ?? 14_400) * 1000;
    return accessToken;
  };

  const rpc = async (endpoint: string, body: unknown) => {
    const response = await fetch(`https://api.dropboxapi.com/2/${endpoint}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.status === 401) throw new ConnectorAuthError("Dropbox access was revoked. Reconnect Dropbox.");
    if (!response.ok) throw new Error(`Dropbox ${endpoint} failed (${response.status}): ${await response.text()}`);
    return response.json();
  };

  return {
    async *list(sourceConfig) {
      const raw = String(sourceConfig.path ?? "").trim();
      // Dropbox wants "" for the root and "/Folder" otherwise.
      const root = raw === "/" ? "" : raw ? `/${raw.replace(/^\/+|\/+$/g, "")}` : "";

      let page = await rpc("files/list_folder", { path: root, recursive: true, limit: 2000 });
      while (true) {
        for (const entry of page.entries as DropboxEntry[]) {
          if (entry[".tag"] !== "file") continue;
          const fullPath = entry.path_display ?? `/${entry.name}`;
          const relative = root && fullPath.toLowerCase().startsWith(root.toLowerCase())
            ? fullPath.slice(root.length)
            : fullPath;
          const file: RemoteFile = {
            ref: entry.id,
            name: entry.name || baseNameOf(fullPath),
            folderPath: folderPathOf(relative),
            size: entry.size ?? null,
            mimeType: null,
          };
          yield file;
        }
        if (!page.has_more) break;
        page = await rpc("files/list_folder/continue", { cursor: page.cursor });
      }
    },

    async open(file) {
      const response = await fetch("https://content.dropboxapi.com/2/files/download", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${await token()}`,
          // File ids ("id:…") are ASCII, which this header requires.
          "Dropbox-API-Arg": JSON.stringify({ path: file.ref }),
        },
      });
      if (response.status === 401) throw new ConnectorAuthError("Dropbox access was revoked. Reconnect Dropbox.");
      if (!response.ok || !response.body) {
        throw new Error(`Dropbox download failed (${response.status}) for ${file.name}`);
      }
      return {
        stream: Readable.fromWeb(response.body as import("node:stream/web").ReadableStream),
        size: file.size,
        mimeType: null,
      };
    },
  };
}
