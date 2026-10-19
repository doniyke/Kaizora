// Server-side storage for the agency library: signed URLs, streaming reads,
// range reads, and uploads that never hold a multi-GB file in memory.
//
// Server only — this uses the service role.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable, Transform, pipeline as connectStreams } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as tus from "tus-js-client";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { PermanentJobError } from "@/lib/agency/jobs";
import { withTimeout } from "@/lib/agency/timeouts";
import {
  LIBRARY_BUCKET,
  TUS_CHUNK_SIZE,
  resumableUploadEndpoint,
} from "@/lib/agency/uploadEndpoint";

export { LIBRARY_BUCKET };

/** Long enough for a worker to stream a large archive end to end. */
export const WORKER_URL_TTL_SECONDS = 24 * 60 * 60;

// Storage normally answers in well under a second. A request that hangs
// fails after these limits and the job retries, instead of waiting forever.
const STORAGE_ANSWER_TIMEOUT_MS = 60_000;
const RANGE_READ_TIMEOUT_MS = 120_000;
// A stream may rightly run for hours; only one that stops sending is cut off.
const STREAM_STALL_TIMEOUT_MS = 120_000;

export async function signedUrl(
  path: string,
  expiresIn = 3600,
  bucket = LIBRARY_BUCKET,
): Promise<string> {
  const { data, error } = await withTimeout(
    supabaseAdmin.storage.from(bucket).createSignedUrl(path, expiresIn),
    STORAGE_ANSWER_TIMEOUT_MS,
    "Storage didn't answer when asked for a link to the file.",
  );
  if (error || !data?.signedUrl) {
    throw new PermanentJobError(`Stored file not found: ${path} (${error?.message ?? "no URL"})`);
  }
  return data.signedUrl;
}

/** Many at once for the library grid; missing paths are simply absent from the map. */
export async function signedUrls(
  paths: string[],
  expiresIn = 3600,
  bucket = LIBRARY_BUCKET,
): Promise<Map<string, string>> {
  const unique = Array.from(new Set(paths.filter(Boolean)));
  const result = new Map<string, string>();
  if (unique.length === 0) return result;

  const { data } = await supabaseAdmin.storage.from(bucket).createSignedUrls(unique, expiresIn);
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl) result.set(entry.path, entry.signedUrl);
  }
  return result;
}

export async function fetchRange(url: string, start: number, endInclusive: number): Promise<Buffer> {
  const response = await fetch(url, {
    headers: { Range: `bytes=${start}-${endInclusive}` },
    signal: AbortSignal.timeout(RANGE_READ_TIMEOUT_MS),
  });
  if (response.status !== 206 && !(response.status === 200 && start === 0)) {
    throw new Error(`Range read failed (${response.status}) for bytes ${start}-${endInclusive}`);
  }
  const body = Buffer.from(await response.arrayBuffer());
  // A server that ignored the Range header sent the whole object.
  return response.status === 200 ? body.subarray(0, endInclusive - start + 1) : body;
}

/** Total size from a one-byte range read — works on any URL that honors Range. */
export async function remoteSize(url: string): Promise<number> {
  const response = await fetch(url, {
    headers: { Range: "bytes=0-0" },
    signal: AbortSignal.timeout(STORAGE_ANSWER_TIMEOUT_MS),
  });
  if (response.status === 404 || response.status === 400) {
    throw new PermanentJobError(`Stored file not found (${response.status}).`);
  }
  const contentRange = response.headers.get("content-range");
  const total = contentRange?.match(/\/(\d+)$/)?.[1];
  await response.body?.cancel().catch(() => undefined);
  if (total) return Number(total);
  const length = Number(response.headers.get("content-length"));
  if (response.ok && Number.isFinite(length)) return length;
  throw new Error(`Could not read the size of the stored file (${response.status}).`);
}

export async function openUrlStream(url: string): Promise<{ stream: Readable; size: number | null; contentType: string | null }> {
  const controller = new AbortController();
  const noAnswer = setTimeout(
    () => controller.abort(new Error("Storage didn't answer when the file was requested.")),
    STORAGE_ANSWER_TIMEOUT_MS,
  );
  const response = await fetch(url, { signal: controller.signal }).finally(() => clearTimeout(noAnswer));
  if (response.status === 404 || response.status === 400) {
    throw new PermanentJobError(`Stored file not found (${response.status}).`);
  }
  if (!response.ok || !response.body) {
    throw new Error(`Could not read the stored file (${response.status}).`);
  }
  const length = Number(response.headers.get("content-length"));

  // Cut the download off if storage stops sending. Data waiting on a slow
  // reader (an upload, say) is the reader's pace, not a stall.
  const watched = new Transform({
    transform(chunk, _encoding, callback) {
      stall.refresh();
      callback(null, chunk);
    },
  });
  const stall = setTimeout(() => {
    if (watched.readableLength > 0 || watched.writableLength > 0) {
      stall.refresh();
      return;
    }
    controller.abort(new Error("Storage stopped sending the file."));
  }, STREAM_STALL_TIMEOUT_MS);
  connectStreams(
    Readable.fromWeb(response.body as import("node:stream/web").ReadableStream),
    watched,
    (error) => {
      clearTimeout(stall);
      if (error) controller.abort(error);
    },
  );

  return {
    stream: watched,
    size: Number.isFinite(length) && length > 0 ? length : null,
    contentType: response.headers.get("content-type"),
  };
}

export async function openObjectStream(path: string, bucket = LIBRARY_BUCKET) {
  return openUrlStream(await signedUrl(path, WORKER_URL_TTL_SECONDS, bucket));
}

/** Read a whole object, refusing anything over `maxBytes` (images, audio, text — never video). */
export async function downloadBuffer(
  path: string,
  maxBytes: number,
  bucket = LIBRARY_BUCKET,
): Promise<Buffer> {
  const { stream, size } = await openObjectStream(path, bucket);
  if (size != null && size > maxBytes) {
    stream.destroy();
    throw new PermanentJobError(`File is ${size} bytes, over the ${maxBytes}-byte limit for this step.`);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > maxBytes) {
      stream.destroy();
      throw new PermanentJobError(`File is over the ${maxBytes}-byte limit for this step.`);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

/**
 * A pass-through that hashes and counts what flows through it, so a file is
 * fingerprinted for de-duplication in the same pass that uploads it.
 */
export function hashingTap(): { tap: Transform; result: () => { sha256: string; bytes: number } } {
  const hash = createHash("sha256");
  let bytes = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      bytes += chunk.length;
      callback(null, chunk);
    },
  });
  let digest: string | null = null;
  return {
    tap,
    result: () => {
      digest ??= hash.digest("hex");
      return { sha256: digest, bytes };
    },
  };
}

export async function uploadBuffer(
  path: string,
  buffer: Buffer,
  contentType: string,
  bucket = LIBRARY_BUCKET,
): Promise<void> {
  const { error } = await supabaseAdmin.storage
    .from(bucket)
    .upload(path, buffer, { contentType, upsert: true });
  if (error) throw new Error(`Upload to ${bucket}/${path} failed: ${error.message}`);
}

function tusUpload(
  input: Readable,
  size: number,
  path: string,
  contentType: string,
  bucket: string,
): Promise<void> {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return new Promise((resolve, reject) => {
    // tus-js-client's Node build reads Readable streams when chunkSize is set;
    // its typings only name the browser inputs.
    const upload = new tus.Upload(input as unknown as Buffer, {
      endpoint: resumableUploadEndpoint(process.env.NEXT_PUBLIC_SUPABASE_URL!),
      chunkSize: TUS_CHUNK_SIZE,
      uploadSize: size,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      headers: {
        authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        "x-upsert": "true",
      },
      metadata: {
        bucketName: bucket,
        objectName: path,
        contentType,
        cacheControl: "3600",
      },
      onError: (error) => reject(error),
      onSuccess: () => resolve(),
    });
    upload.start();
  });
}

/**
 * Upload a stream of known or unknown size. Small files go up in one request;
 * large ones over TUS in 6 MB chunks. A stream of unknown size is spooled to
 * a temp file first, because a resumable upload has to declare its length.
 */
export async function uploadStream(options: {
  path: string;
  stream: Readable;
  size: number | null;
  contentType: string;
  bucket?: string;
}): Promise<void> {
  const bucket = options.bucket ?? LIBRARY_BUCKET;

  if (options.size != null && options.size <= TUS_CHUNK_SIZE) {
    const chunks: Buffer[] = [];
    for await (const chunk of options.stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    await uploadBuffer(options.path, Buffer.concat(chunks), options.contentType, bucket);
    return;
  }

  if (options.size != null) {
    // Bound the pass-through so a fast source can't race ahead of the upload.
    const throttle = new PassThrough({ highWaterMark: TUS_CHUNK_SIZE });
    options.stream.on("error", (error) => throttle.destroy(error));
    options.stream.pipe(throttle);
    await tusUpload(throttle, options.size, options.path, options.contentType, bucket);
    return;
  }

  const dir = await mkdtemp(join(tmpdir(), "kz-spool-"));
  const file = join(dir, "upload.bin");
  try {
    await pipeline(options.stream, createWriteStream(file));
    const { size } = await stat(file);
    if (size <= TUS_CHUNK_SIZE) {
      await uploadStream({ ...options, stream: createReadStream(file), size });
    } else {
      await tusUpload(createReadStream(file), size, options.path, options.contentType, bucket);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Upload a local file (a repaired re-encode, a spooled download). */
export async function uploadFile(
  path: string,
  filePath: string,
  contentType: string,
  bucket = LIBRARY_BUCKET,
): Promise<number> {
  const { size } = await stat(filePath);
  await uploadStream({ path, stream: createReadStream(filePath), size, contentType, bucket });
  return size;
}

export async function removeObjects(paths: string[], bucket = LIBRARY_BUCKET): Promise<void> {
  const unique = Array.from(new Set(paths.filter(Boolean)));
  for (let i = 0; i < unique.length; i += 500) {
    await supabaseAdmin.storage.from(bucket).remove(unique.slice(i, i + 500));
  }
}

/** Copy an object between buckets (library → marketplace on listing). */
export async function copyObject(
  fromPath: string,
  toPath: string,
  fromBucket: string,
  toBucket: string,
): Promise<void> {
  const { error } = await supabaseAdmin.storage
    .from(fromBucket)
    .copy(fromPath, toPath, { destinationBucket: toBucket });
  if (!error) return;

  // Older storage APIs can't copy across buckets — stream it instead.
  const { stream, size, contentType } = await openUrlStream(
    await signedUrl(fromPath, WORKER_URL_TTL_SECONDS, fromBucket),
  );
  await uploadStream({
    path: toPath,
    stream,
    size,
    contentType: contentType ?? "application/octet-stream",
    bucket: toBucket,
  });
}
