// Connector imports: `connector_sync` lists a remote folder and queues one
// `ingest_remote` job per file, so a 50,000-file Drive folder is 50,000 small
// retryable jobs rather than one fragile copy.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { decryptJson } from "@/lib/agency/secrets";
import {
  bumpImport,
  enqueueJobs,
  heartbeatJob,
  PermanentJobError,
  type LibraryJob,
  type NewJob,
} from "@/lib/agency/jobs";
import { importKeepsPrivate, ingestStream, queueArchive, remoteObjectPath } from "@/lib/agency/ingest";
import { isArchive, joinFolderPath, shouldSkipEntry } from "@/lib/agency/media";
import { uploadStream } from "@/lib/agency/storage";
import { dropboxConnector } from "@/lib/agency/connectors/dropbox";
import { googleDriveConnector } from "@/lib/agency/connectors/googleDrive";
import { s3Connector, type S3Config, type S3Credentials } from "@/lib/agency/connectors/s3";
import { figmaConnector, type FigmaCredentials } from "@/lib/agency/connectors/figma";
import {
  ConnectorAuthError,
  type ConnectorClient,
  type ConnectorRow,
  type RemoteFile,
} from "@/lib/agency/connectors/types";

export const CONNECTOR_PUBLIC_COLUMNS = "id, provider, label, config, status, last_error, created_at, updated_at";

export async function loadConnector(id: string, ownerId: string): Promise<ConnectorRow | null> {
  const { data } = await supabaseAdmin
    .from("library_connectors")
    .select("id, owner_id, provider, label, credentials_encrypted, config, status")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  return (data as ConnectorRow | null) ?? null;
}

export function connectorClient(row: ConnectorRow): ConnectorClient {
  switch (row.provider) {
    case "s3":
      return s3Connector(
        decryptJson<S3Credentials>(row.credentials_encrypted),
        row.config as unknown as S3Config,
      );
    case "dropbox":
      return dropboxConnector(decryptJson<{ refreshToken: string }>(row.credentials_encrypted));
    case "google_drive":
      return googleDriveConnector(decryptJson<{ refreshToken: string }>(row.credentials_encrypted));
    case "figma":
      return figmaConnector(decryptJson<FigmaCredentials>(row.credentials_encrypted));
  }
}

async function markConnectorBroken(id: string, error: ConnectorAuthError) {
  await supabaseAdmin
    .from("library_connectors")
    .update({ status: "error", last_error: error.message })
    .eq("id", id);
}

async function connectorFor(job: LibraryJob): Promise<{ row: ConnectorRow; client: ConnectorClient }> {
  const connectorId = String(job.payload.connector_id ?? "");
  const row = await loadConnector(connectorId, job.owner_id);
  if (!row) throw new PermanentJobError("The storage connection for this import was removed.");
  if (row.status === "revoked") throw new PermanentJobError("The storage connection was disconnected.");
  return { row, client: connectorClient(row) };
}

const QUEUE_BATCH = 200;

export async function runConnectorSync(job: LibraryJob): Promise<Record<string, unknown>> {
  const { row, client } = await connectorFor(job);
  const { data: importRow } = await supabaseAdmin
    .from("library_imports")
    .select("source_config, label")
    .eq("id", job.import_id ?? "")
    .maybeSingle();
  if (!importRow) throw new PermanentJobError("Import not found.");

  let listed = 0;
  let skipped = 0;
  let batch: NewJob[] = [];

  const flush = async () => {
    if (batch.length === 0) return;
    await enqueueJobs(batch);
    await bumpImport(job.import_id, { discovered: batch.length });
    batch = [];
    await heartbeatJob(job.id);
  };

  try {
    for await (const file of client.list(importRow.source_config ?? {})) {
      const path = joinFolderPath(file.folderPath, file.name);
      if (shouldSkipEntry(path)) continue;
      if (file.skipReason) {
        skipped += 1;
        continue;
      }
      listed += 1;
      batch.push({
        owner_id: job.owner_id,
        import_id: job.import_id,
        kind: "ingest_remote",
        payload: { connector_id: row.id, file },
      });
      if (batch.length >= QUEUE_BATCH) await flush();
    }
    await flush();
  } catch (error) {
    if (error instanceof ConnectorAuthError) {
      await markConnectorBroken(row.id, error);
      throw new PermanentJobError(error.message);
    }
    throw error;
  }

  if (skipped > 0) await bumpImport(job.import_id, { discovered: skipped, skipped });
  return { listed, skipped };
}

export async function runIngestRemote(job: LibraryJob): Promise<Record<string, unknown>> {
  const { row, client } = await connectorFor(job);
  const file = job.payload.file as RemoteFile;

  let remote;
  try {
    remote = await client.open(file);
  } catch (error) {
    if (error instanceof ConnectorAuthError) {
      await markConnectorBroken(row.id, error);
      throw new PermanentJobError(error.message);
    }
    throw error;
  }

  const objectPath = remoteObjectPath(job.owner_id, job.import_id, file.name);

  if (isArchive(file.name, remote.mimeType)) {
    await uploadStream({ path: objectPath, stream: remote.stream, size: remote.size, contentType: "application/zip" });
    await queueArchive({
      ownerId: job.owner_id,
      importId: job.import_id,
      objectPath,
      archiveName: file.name,
      folderPrefix: joinFolderPath(file.folderPath, file.name),
    });
    return { archive: true };
  }

  const outcome = await ingestStream({
    ownerId: job.owner_id,
    importId: job.import_id,
    source: row.provider,
    isPrivate: await importKeepsPrivate(job.import_id),
    sourceRef: file.ref,
    folderPath: file.folderPath,
    fileName: file.name,
    mimeType: remote.mimeType ?? file.mimeType,
    size: remote.size,
    stream: remote.stream,
    objectPath,
  });

  await bumpImport(job.import_id, {
    ingested: outcome.outcome === "ingested" ? 1 : 0,
    duplicate: outcome.outcome === "duplicate" ? 1 : 0,
    bytes: outcome.outcome === "ingested" ? outcome.bytes : 0,
  });
  return { outcome: outcome.outcome, asset_id: outcome.assetId };
}
