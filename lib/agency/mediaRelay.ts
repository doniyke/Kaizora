// A loopback relay that lets ffmpeg and ffprobe read storage links.
//
// The bundled binaries (ffmpeg-static, ffprobe-static) are statically linked
// and crash with a segfault as soon as they look up a hostname, so they
// can't open a signed storage URL themselves — every library video failed
// as "ffprobe exited with null". 127.0.0.1 needs no lookup: ffmpeg reads
// http://127.0.0.1:<port>/<id>, and this server forwards each request,
// Range header included, to the real URL with Node's fetch. Seeking still
// reads only the bytes it needs.
//
// Only URLs registered here are served, under a random id, and only on the
// loopback interface.

import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";

const targets = new Map<string, string>();
let listening: Promise<number> | null = null;

// Passed back to ffmpeg; anything else (cookies, CORS) is irrelevant to it.
const FORWARDED_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges", "last-modified", "etag"];

async function relay(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const target = targets.get((req.url ?? "").slice(1));
  if (!target || (req.method !== "GET" && req.method !== "HEAD")) {
    res.writeHead(404).end();
    return;
  }

  const controller = new AbortController();
  res.on("close", () => controller.abort());
  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers: req.headers.range ? { Range: req.headers.range } : {},
      signal: controller.signal,
    });
    const headers: Record<string, string> = {};
    for (const name of FORWARDED_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) headers[name] = value;
    }
    // fetch has already decompressed the body, so the length no longer applies.
    if (upstream.headers.get("content-encoding")) delete headers["content-length"];
    res.writeHead(upstream.status, headers);

    if (!upstream.body || req.method === "HEAD") {
      res.end();
      return;
    }
    Readable.fromWeb(upstream.body as import("node:stream/web").ReadableStream)
      .on("error", () => res.destroy())
      .pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  }
}

function start(): Promise<number> {
  listening ??= new Promise<number>((resolve, reject) => {
    const server = createServer((req, res) => void relay(req, res));
    server.on("error", (error) => {
      listening = null;
      reject(error);
    });
    server.listen(0, "127.0.0.1", () => {
      // Never keep the process alive just for the relay.
      server.unref();
      resolve((server.address() as AddressInfo).port);
    });
  });
  return listening;
}

/** A loopback URL serving `url`, valid until `release` is called. */
export async function relayUrl(url: string): Promise<{ url: string; release: () => void }> {
  const port = await start();
  const id = randomUUID();
  targets.set(id, url);
  return { url: `http://127.0.0.1:${port}/${id}`, release: () => targets.delete(id) };
}

/** Remote URLs among a command's arguments; local paths and options pass through. */
export function isRemoteUrl(arg: string): boolean {
  return /^https?:\/\//i.test(arg) && !/^https?:\/\/127\.0\.0\.1[:/]/i.test(arg);
}
