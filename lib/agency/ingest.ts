// Phase 1 ingest: get every file into the library bucket exactly once.
//
// A file is fingerprinted (SHA-256) in the same pass that uploads it. If the
// owner already has a file with that fingerprint the new copy is removed and
// counted as a duplicate; otherwise it becomes a library asset and is queued
// for analysis.

import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { supabaseAdmin } from "@/lib/supabaseServer";
import {
  bumpImport,
  checkpointJob,
  enqueueJobs,
  heartbeatJob,
  PermanentJobError,
  type LibraryJob,
} from "@/lib/agency/jobs";
import {
  baseNameOf,
  extensionOf,
  folderPathOf,
  folderTagsFor,
  isArchive,
  joinFolderPath,
  libraryObjectPath,
  mimeTypeFor,
  modalityFor,
  shouldSkipEntry,
  titleFromFileName,
} from "@/lib/agency/media";
import {
  hashingTap,
  openObjectStream,
  removeObjects,
  signedUrl,
  uploadStream,
  WORKER_URL_TTL_SECONDS,
} from "@/lib/agency/storage";
import { openRemoteZip, zipEntries } from "@/lib/agency/zip";

type LibrarySource = "upload" | "archive" | "google_drive" | "dropbox" | "s3" | "figma";

export interface RegisterInput {
  ownerId: string;
  importId: string | null;
  source: LibrarySource;
  sourceRef: string | null;
  folderPath: string;
  fileName: string;
  mimeType: string | null;
  sha256: string;
  bytes: number;
  storagePath: string;
  /** Client work: never listed (the import was marked "keep private"). */
  isPrivate?: boolean;
}

export type IngestOutcome =
  | { outcome: "ingested"; assetId: string; bytes: number }
  | { outcome: "duplicate"; assetId: string; bytes: number };

/** Record a file that is already in the bucket, or drop it as a duplicate. */
export async function registerLibraryFile(input: RegisterInput): Promise<IngestOutcome> {
  const findExisting = async () => {
    const { data } = await supabaseAdmin
      .from("library_assets")
      .select("id, storage_path")
      .eq("owner_id", input.ownerId)
      .eq("sha256", input.sha256)
      .maybeSingle();
    return data as { id: string; storage_path: string } | null;
  };

  const existing = await findExisting();
  if (existing) {
    if (existing.storage_path !== input.storagePath) await removeObjects([input.storagePath]);
    return { outcome: "duplicate", assetId: existing.id, bytes: input.bytes };
  }

  const mimeType = mimeTypeFor(input.fileName, input.mimeType);
  // The client and campaign named on the import apply to every file in it.
  const { data: fromImport } = input.importId
    ? await supabaseAdmin
        .from("library_imports")
        .select("client_name, campaign_name")
        .eq("id", input.importId)
        .maybeSingle()
    : { data: null };
  const { data, error } = await supabaseAdmin
    .from("library_assets")
    .insert({
      owner_id: input.ownerId,
      import_id: input.importId,
      storage_path: input.storagePath,
      source: input.source,
      source_ref: input.sourceRef,
      source_path: input.folderPath,
      folder_tags: folderTagsFor(input.folderPath),
      file_name: baseNameOf(input.fileName) || input.fileName,
      file_ext: extensionOf(input.fileName) || null,
      mime_type: mimeType,
      size_bytes: input.bytes,
      sha256: input.sha256,
      modality: modalityFor(input.fileName, mimeType),
      title: titleFromFileName(input.fileName),
      status: "queued",
      is_private: input.isPrivate ?? false,
      client_name: fromImport?.client_name ?? null,
      campaign_name: fromImport?.campaign_name ?? null,
    })
    .select("id")
    .single();

  if (error) {
    // Two workers ingested the same file at the same moment; the other won.
    if (error.code === "23505") {
      const winner = await findExisting();
      if (winner) {
        if (winner.storage_path !== input.storagePath) await removeObjects([input.storagePath]);
        return { outcome: "duplicate", assetId: winner.id, bytes: input.bytes };
      }
    }
    throw new Error(`Could not record library asset: ${error.message}`);
  }

  await enqueueJobs([
    { owner_id: input.ownerId, kind: "analyze", library_asset_id: data.id },
  ]);
  return { outcome: "ingested", assetId: data.id, bytes: input.bytes };
}

/** Upload a stream into the bucket, fingerprinting it on the way, then register it. */
export async function ingestStream(input: {
  ownerId: string;
  importId: string | null;
  source: LibrarySource;
  sourceRef: string | null;
  folderPath: string;
  fileName: string;
  mimeType: string | null;
  size: number | null;
  stream: Readable;
  objectPath: string;
  isPrivate?: boolean;
}): Promise<IngestOutcome> {
  const { tap, result } = hashingTap();
  input.stream.on("error", (error) => tap.destroy(error));
  input.stream.pipe(tap);

  await uploadStream({
    path: input.objectPath,
    stream: tap,
    size: input.size,
    contentType: mimeTypeFor(input.fileName, input.mimeType),
  });

  const { sha256, bytes } = result();
  if (input.size != null && bytes !== input.size) {
    await removeObjects([input.objectPath]);
    throw new Error(`Expected ${input.size} bytes from ${input.fileName} but read ${bytes}.`);
  }

  return registerLibraryFile({ ...input, sha256, bytes, storagePath: input.objectPath });
}

async function sha256OfObject(path: string): Promise<{ sha256: string; bytes: number }> {
  const { stream } = await openObjectStream(path);
  const { tap, result } = hashingTap();
  stream.on("error", (error) => tap.destroy(error));
  stream.pipe(tap);
  // Drain: the tap only needs to see the bytes.
  for await (const chunk of tap) void chunk;
  return result();
}

/** Queue an archive that is already in the bucket for unpacking. */
export async function queueArchive(options: {
  ownerId: string;
  importId: string | null;
  objectPath: string;
  archiveName: string;
  folderPrefix: string;
  depth?: number;
}): Promise<void> {
  await enqueueJobs([
    {
      owner_id: options.ownerId,
      import_id: options.importId,
      kind: "unpack_archive",
      payload: {
        object_path: options.objectPath,
        archive_name: options.archiveName,
        folder_prefix: options.folderPrefix,
        depth: options.depth ?? 0,
      },
    },
  ]);
}

const keepPrivateCache = new Map<string, { value: boolean; at: number }>();

/** Was this import marked "keep private"? Cached briefly: an archive asks once per entry. */
export async function importKeepsPrivate(importId: string | null): Promise<boolean> {
  if (!importId) return false;
  const cached = keepPrivateCache.get(importId);
  if (cached && Date.now() - cached.at < 60_000) return cached.value;
  const { data } = await supabaseAdmin
    .from("library_imports")
    .select("keep_private")
    .eq("id", importId)
    .maybeSingle();
  const value = Boolean(data?.keep_private);
  keepPrivateCache.set(importId, { value, at: Date.now() });
  return value;
}

// ── Jobs ────────────────────────────────────────────────────────────────────

/** A file the browser uploaded straight into the bucket. */
export async function runIngestUpload(job: LibraryJob): Promise<Record<string, unknown>> {
  const objectPath = String(job.payload.object_path ?? "");
  const fileName = String(job.payload.file_name ?? baseNameOf(objectPath));
  const folderPath = String(job.payload.folder_path ?? "");
  if (!objectPath.startsWith(`${job.owner_id}/`)) {
    throw new PermanentJobError("Upload path does not belong to this account.");
  }

  if (isArchive(fileName, job.payload.mime_type as string | null)) {
    await queueArchive({
      ownerId: job.owner_id,
      importId: job.import_id,
      objectPath,
      archiveName: fileName,
      folderPrefix: joinFolderPath(folderPath, fileName),
    });
    return { archive: true };
  }

  const { sha256, bytes } = await sha256OfObject(objectPath);
  const outcome = await registerLibraryFile({
    ownerId: job.owner_id,
    importId: job.import_id,
    source: "upload",
    sourceRef: fileName,
    folderPath,
    fileName,
    mimeType: (job.payload.mime_type as string | null) ?? null,
    isPrivate: await importKeepsPrivate(job.import_id),
    sha256,
    bytes,
    storagePath: objectPath,
  });

  await bumpImport(job.import_id, {
    discovered: 1,
    ingested: outcome.outcome === "ingested" ? 1 : 0,
    duplicate: outcome.outcome === "duplicate" ? 1 : 0,
    bytes: outcome.outcome === "ingested" ? bytes : 0,
  });
  return { outcome: outcome.outcome, asset_id: outcome.assetId };
}

const MAX_ARCHIVE_DEPTH = 2;
const CHECKPOINT_EVERY = 10;

/**
 * Unpack a zip that is in the bucket, one entry at a time. Progress is
 * checkpointed on the job, so a worker that dies halfway resumes where it
 * stopped instead of re-ingesting (and double-counting) the first half.
 */
export async function runUnpackArchive(job: LibraryJob): Promise<Record<string, unknown>> {
  const objectPath = String(job.payload.object_path ?? "");
  const folderPrefix = String(job.payload.folder_prefix ?? "");
  const depth = Number(job.payload.depth ?? 0);
  const resumeFrom = Number(job.result?.entries_done ?? 0);
  const isPrivate = await importKeepsPrivate(job.import_id);

  const url = await signedUrl(objectPath, WORKER_URL_TTL_SECONDS);
  const { zipfile } = await openRemoteZip(url).catch((error) => {
    throw new PermanentJobError(`Not a readable zip archive: ${(error as Error).message}`);
  });

  let index = 0;
  let failed = Number(job.result?.failed ?? 0);
  let lastBeat = Date.now();

  try {
    for await (const entry of zipEntries(zipfile)) {
      index += 1;
      if (index <= resumeFrom) continue;
      if (Date.now() - lastBeat > 30_000) {
        await heartbeatJob(job.id);
        lastBeat = Date.now();
      }

      const entryPath = entry.fileName;
      if (shouldSkipEntry(entryPath)) continue;

      const fileName = baseNameOf(entryPath);
      const folderPath = joinFolderPath(folderPrefix, folderPathOf(entryPath));

      if (entry.isEncrypted()) {
        await bumpImport(job.import_id, { discovered: 1, skipped: 1 });
        continue;
      }

      try {
        const stream = await zipfile.openReadStreamPromise(entry);
        const objectPath = libraryObjectPath(
          job.owner_id,
          job.import_id ?? "loose",
          // Deterministic per entry, so a resumed job overwrites rather than duplicates.
          `${job.id}-${index}`,
          fileName,
        );

        if (isArchive(fileName) && depth < MAX_ARCHIVE_DEPTH) {
          // A zip inside the zip: store it and unpack it as its own job.
          await uploadStream({
            path: objectPath,
            stream,
            size: entry.uncompressedSize,
            contentType: "application/zip",
          });
          await queueArchive({
            ownerId: job.owner_id,
            importId: job.import_id,
            objectPath,
            archiveName: fileName,
            folderPrefix: joinFolderPath(folderPath, fileName),
            depth: depth + 1,
          });
        } else {
          const outcome = await ingestStream({
            ownerId: job.owner_id,
            importId: job.import_id,
            source: "archive",
            isPrivate,
            sourceRef: `${String(job.payload.archive_name ?? "")}:${entryPath}`,
            folderPath,
            fileName,
            mimeType: null,
            size: entry.uncompressedSize,
            stream,
            objectPath,
          });
          await bumpImport(job.import_id, {
            discovered: 1,
            ingested: outcome.outcome === "ingested" ? 1 : 0,
            duplicate: outcome.outcome === "duplicate" ? 1 : 0,
            bytes: outcome.outcome === "ingested" ? outcome.bytes : 0,
          });
        }
      } catch (error) {
        failed += 1;
        console.error("[agency/unpack] entry failed", { job: job.id, entryPath, error });
        await bumpImport(job.import_id, { discovered: 1, failed: 1 });
      }

      if (index % CHECKPOINT_EVERY === 0) {
        await checkpointJob(job.id, { entries_done: index, failed });
      }
    }
  } finally {
    zipfile.close();
  }

  // Unpacked cleanly: the archive itself is no longer needed. Kept when
  // anything failed, so the import can be retried from it.
  if (failed === 0) await removeObjects([objectPath]);
  return { entries_done: index, failed };
}

/** A unique object path for a single remote file. */
export function remoteObjectPath(ownerId: string, importId: string | null, fileName: string): string {
  return libraryObjectPath(ownerId, importId ?? "loose", randomUUID(), fileName);
}
