// Figma: the top-level frames of a Figma file, exported as PNG at 2x and imported into the library
// (build order step 3, "Adobe, Figma and marketing systems"). Uses a personal access token with
// read-only file access (Figma → Settings → Security → Personal access tokens, scope "File content: read").

import { Readable } from "node:stream";
import { ConnectorAuthError, type ConnectorClient, type RemoteFile } from "@/lib/agency/connectors/types";

const API = "https://api.figma.com/v1";
const FRAME_TYPES = new Set(["FRAME", "COMPONENT", "COMPONENT_SET", "SECTION"]);
const EXPORT_BATCH = 40;
const MAX_FRAMES = 500;

export interface FigmaCredentials {
  token: string;
}

/** The file key from a Figma link (figma.com/design/<key>/… or /file/<key>/…), or a bare key. */
export function figmaFileKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const fromUrl = trimmed.match(/figma\.com\/(?:design|file|proto|board)\/([A-Za-z0-9]{10,64})/);
  if (fromUrl) return fromUrl[1];
  return /^[A-Za-z0-9]{10,64}$/.test(trimmed) ? trimmed : null;
}

async function figma<T>(token: string, path: string): Promise<T> {
  const response = await fetch(`${API}${path}`, { headers: { "X-Figma-Token": token }, signal: AbortSignal.timeout(60_000) });
  if (response.status === 403 || response.status === 401) throw new ConnectorAuthError("Figma refused the token. Make a new personal access token with file read access.");
  if (!response.ok) throw new Error(`Figma answered ${response.status}${response.status === 404 ? ": that file wasn't found, or the token can't open it" : ""}.`);
  return (await response.json()) as T;
}

/** Checks the token and returns who it belongs to. */
export async function verifyFigmaAccess(credentials: FigmaCredentials): Promise<string> {
  const me = await figma<{ email?: string; handle?: string }>(credentials.token, "/me");
  return me.email || me.handle || "Figma";
}

interface FigmaNode {
  id: string;
  name: string;
  type: string;
  children?: FigmaNode[];
}

const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 120) || "Frame";

export function figmaConnector(credentials: FigmaCredentials): ConnectorClient {
  return {
    async *list(sourceConfig) {
      const key = figmaFileKey(sourceConfig.file_url ?? sourceConfig.file_key);
      if (!key) throw new Error("Paste the link to a Figma file.");
      const file = await figma<{ name: string; document: FigmaNode }>(credentials.token, `/files/${key}?depth=2`);
      const frames: Array<{ node: FigmaNode; page: string }> = [];
      for (const page of file.document.children ?? []) {
        for (const node of page.children ?? []) {
          if (FRAME_TYPES.has(node.type) && frames.length < MAX_FRAMES) frames.push({ node, page: page.name });
        }
      }
      for (let i = 0; i < frames.length; i += EXPORT_BATCH) {
        const batch = frames.slice(i, i + EXPORT_BATCH);
        const ids = batch.map((f) => f.node.id).join(",");
        const exported = await figma<{ images?: Record<string, string | null>; err?: string | null }>(credentials.token, `/images/${key}?ids=${encodeURIComponent(ids)}&format=png&scale=2`);
        for (const { node, page } of batch) {
          const url = exported.images?.[node.id];
          const entry: RemoteFile = {
            ref: url ?? `figma:${node.id}`,
            name: `${safeName(node.name)}.png`,
            folderPath: `${safeName(file.name)}/${safeName(page)}`,
            size: null,
            mimeType: "image/png",
          };
          if (!url) entry.skipReason = "Figma couldn't export this frame (it may be empty).";
          yield entry;
        }
      }
    },
    async open(file) {
      if (!/^https:\/\//.test(file.ref)) throw new Error("This frame has no export.");
      const response = await fetch(file.ref, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok || !response.body) throw new Error(`The frame's export couldn't be downloaded (${response.status}).`);
      return {
        stream: Readable.fromWeb(response.body as unknown as import("node:stream/web").ReadableStream),
        size: Number(response.headers.get("content-length")) || null,
        mimeType: "image/png",
      };
    },
  };
}
