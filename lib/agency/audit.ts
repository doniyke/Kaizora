// Phase 3: the audit + fix agent.
//
// A sweep (see worker.ts) queues an `audit` job for every asset that has gone
// longer than its account's audit interval without a check, so the whole
// library is re-checked around the clock. Each job probes the file, applies
// the audit rules, repairs what is safe to repair, and records what it found.
//
// Repairs are non-destructive: the first time a file is repaired, the
// original stays at `original_storage_path` and `storage_path` moves to the
// repaired copy.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadAgencyAccount } from "@/lib/agency/access";
import {
  ADVISORY_ISSUES,
  evaluateAudit,
  healthAfterRepairs,
  NEAR_DUPLICATE_MAX_DISTANCE,
  type AuditIssue,
} from "@/lib/agency/auditRules";
import { enqueueJobs, PermanentJobError, type LibraryJob } from "@/lib/agency/jobs";
import { evaluateDeliveryFormat, formatTags, type LoudnessMeasurement } from "@/lib/agency/deliveryFormat";
import { mimeTypeFor } from "@/lib/agency/media";
import {
  loadLibraryAsset,
  routeToAutoList,
  thumbnailPathFor,
  type LibraryAssetRow,
} from "@/lib/agency/analyze";
import {
  measureLoudness,
  probeLibraryFile,
  reencodeAudio,
  reencodeVideo,
  remuxFaststart,
  thumbnailFromImage,
  videoThumbnail,
} from "@/lib/agency/probe";
import {
  removeObjects,
  signedUrl,
  uploadBuffer,
  uploadFile,
  WORKER_URL_TTL_SECONDS,
} from "@/lib/agency/storage";

interface StoredIssue {
  issue: string;
  severity: string;
  repaired: boolean;
  detail: string;
}

async function findNearDuplicate(asset: LibraryAssetRow): Promise<string | null> {
  if (asset.modality !== "image" || !asset.perceptual_hash) return null;
  const { data } = await supabaseAdmin.rpc("find_near_duplicate_image", {
    p_owner: asset.owner_id,
    p_asset: asset.id,
    p_hash: asset.perceptual_hash,
    p_max_distance: NEAR_DUPLICATE_MAX_DISTANCE,
  });
  return (data as string | null) ?? null;
}

/** Re-encode or re-mux into a temp file, upload it beside the original, point the asset at it. */
async function replaceWithRepairedFile(
  asset: LibraryAssetRow,
  repair: "reencode" | "remux_faststart",
): Promise<Record<string, unknown>> {
  const sourceUrl = await signedUrl(asset.storage_path, WORKER_URL_TTL_SECONDS);
  const dir = await mkdtemp(join(tmpdir(), "kz-repair-"));

  // A re-encode changes the container to MP4 (video) or M4A (audio); a
  // re-mux keeps the original container.
  const ext =
    repair === "reencode" ? (asset.modality === "audio" ? "m4a" : "mp4") : asset.file_ext || "mp4";
  const outFile = join(dir, `repaired.${ext}`);

  try {
    if (repair === "remux_faststart") {
      await remuxFaststart(sourceUrl, outFile, asset.duration_seconds);
    } else if (asset.modality === "audio") {
      await reencodeAudio(sourceUrl, outFile, asset.duration_seconds);
    } else {
      await reencodeVideo(sourceUrl, outFile, asset.duration_seconds);
    }

    const newPath = `${asset.owner_id}/repaired/${asset.id}-${Date.now()}.${ext}`;
    const contentType = mimeTypeFor(`file.${ext}`);
    const size = await uploadFile(newPath, outFile, contentType);

    const previousRepair =
      asset.original_storage_path && asset.storage_path !== asset.original_storage_path
        ? asset.storage_path
        : null;

    await supabaseAdmin
      .from("library_assets")
      .update({
        storage_path: newPath,
        original_storage_path: asset.original_storage_path ?? asset.storage_path,
        mime_type: contentType,
        size_bytes: size,
        file_ext: ext,
      })
      .eq("id", asset.id);

    // Only an earlier repaired copy is removed — never the original upload.
    if (previousRepair) await removeObjects([previousRepair]);

    asset.storage_path = newPath;
    return { kind: repair, to: newPath, bytes: size, container: ext };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The file's loudness, measured once per stored version: a repair re-encodes
 * to a new path, which is measured again. Null if it can't be measured.
 */
async function loudnessFor(asset: LibraryAssetRow): Promise<LoudnessMeasurement | null> {
  const cached = (asset.media_info as { loudness?: LoudnessMeasurement & { path?: string } } | null)?.loudness;
  if (cached && cached.path === asset.storage_path && Number.isFinite(cached.integrated)) {
    return { integrated: cached.integrated, truePeak: cached.truePeak ?? null };
  }
  return measureLoudness(asset.storage_path).catch(() => null);
}

export async function runAudit(job: LibraryJob): Promise<Record<string, unknown>> {
  if (!job.library_asset_id) throw new PermanentJobError("Audit job has no asset.");
  const asset = await loadLibraryAsset(job.library_asset_id);
  if (!asset) return { skipped: "asset deleted" };
  if (asset.status === "queued" || asset.status === "processing") {
    return { skipped: "still being analyzed" };
  }

  const probe = await probeLibraryFile(asset);
  const nearDuplicateOf = await findNearDuplicate(asset);
  const issues = evaluateAudit(asset, probe.facts, { nearDuplicateOf });

  const repaired = new Set<AuditIssue>();
  const repairs = new Map<AuditIssue, Record<string, unknown>>();
  const updates: Record<string, unknown> = {};

  // Packaging repairs first: a re-encode also fixes streaming, so a
  // not_streamable issue alongside a bad codec is covered by one pass.
  const ordered = [...issues].sort(
    (a, b) => Number(b.repair === "reencode") - Number(a.repair === "reencode"),
  );

  for (const issue of ordered) {
    if (!issue.repair) continue;
    try {
      switch (issue.repair) {
        case "reencode":
        case "remux_faststart": {
          const alreadyReencoded = [...repaired].some((done) => done.repair === "reencode");
          if (!alreadyReencoded) {
            repairs.set(issue, await replaceWithRepairedFile(asset, issue.repair));
          }
          repaired.add(issue);
          break;
        }
        case "fill_metadata": {
          updates.width = probe.width ?? asset.width;
          updates.height = probe.height ?? asset.height;
          updates.duration_seconds = probe.durationSeconds ?? asset.duration_seconds;
          updates.media_info = { ...asset.media_info, ...probe.mediaInfo };
          repaired.add(issue);
          break;
        }
        case "regenerate_thumbnail": {
          const thumbnail =
            asset.modality === "image" && probe.imageBuffer
              ? await thumbnailFromImage(probe.imageBuffer)
              : asset.modality === "video"
                ? await videoThumbnail(asset.storage_path, probe.durationSeconds ?? asset.duration_seconds)
                : null;
          if (!thumbnail) throw new Error("Could not render a preview frame.");
          const path = thumbnailPathFor(asset);
          await uploadBuffer(path, thumbnail, "image/jpeg");
          updates.thumbnail_path = path;
          repaired.add(issue);
          break;
        }
        case "reclassify": {
          await enqueueJobs([
            { owner_id: asset.owner_id, kind: "analyze", library_asset_id: asset.id },
          ]);
          repairs.set(issue, { kind: "reclassify", queued: true });
          repaired.add(issue);
          break;
        }
      }
    } catch (error) {
      issue.detail = `${issue.detail} Automatic repair failed: ${(error as Error).message.slice(0, 300)}`;
    }
  }

  // Delivery format: does the file fit what it's for? Only for files that
  // play — a broken one has bigger problems.
  if (!issues.some((issue) => issue.severity === "critical")) {
    const account = await loadAgencyAccount(asset.owner_id);
    const width = (updates.width as number | null | undefined) ?? probe.width ?? asset.width;
    const height = (updates.height as number | null | undefined) ?? probe.height ?? asset.height;
    const loudness =
      account && account.loudness_target !== "off" && probe.facts.hasAudioStream
        ? await loudnessFor(asset)
        : null;
    if (loudness) {
      updates.media_info = {
        ...asset.media_info,
        ...((updates.media_info as Record<string, unknown> | undefined) ?? {}),
        loudness: { ...loudness, path: asset.storage_path },
      };
    }
    updates.format_tags = formatTags({ modality: asset.modality, width, height });
    issues.push(
      ...evaluateDeliveryFormat(
        { modality: asset.modality, width, height, folderPath: asset.source_path, fileName: asset.file_name, loudness },
        {
          minResolution: account?.min_resolution ?? "none",
          loudnessTarget: account?.loudness_target ?? "off",
        },
      ),
    );
  }

  const health = healthAfterRepairs(issues, repaired);
  const stored: StoredIssue[] = issues.map((issue) => ({
    issue: issue.issue,
    severity: issue.severity,
    repaired: repaired.has(issue),
    detail: issue.detail,
  }));

  // Record what is new since the last audit, plus every repair made now —
  // re-finding the same open flag every day is not news.
  const previous = new Set(
    (Array.isArray(asset.audit_issues) ? (asset.audit_issues as StoredIssue[]) : [])
      .filter((item) => !item.repaired)
      .map((item) => item.issue),
  );
  const events = issues
    .filter((issue) => repaired.has(issue) || !previous.has(issue.issue))
    .map((issue) => ({
      owner_id: asset.owner_id,
      library_asset_id: asset.id,
      issue: issue.issue,
      severity: issue.severity,
      action: repaired.has(issue) ? "repaired" : "flagged",
      detail: issue.detail,
      repair: repairs.get(issue) ?? null,
    }));
  if (events.length > 0) {
    await supabaseAdmin.from("library_audit_events").insert(events);
  }

  // A new format note doesn't undo a person's acknowledgment of real problems.
  const newFlags = issues.some(
    (issue) => !repaired.has(issue) && !previous.has(issue.issue) && !ADVISORY_ISSUES.has(issue.issue),
  );
  await supabaseAdmin
    .from("library_assets")
    .update({
      ...updates,
      health,
      audit_issues: stored,
      last_audited_at: new Date().toISOString(),
      duplicate_of: nearDuplicateOf,
      ...(newFlags ? { audit_acknowledged_at: null } : {}),
      // An unreadable or corrupt file can't be "ready" for anything.
      ...(issues.some((issue) => issue.issue === "unreadable" || issue.issue === "corrupt")
        ? { status_detail: issues[0].detail }
        : {}),
    })
    .eq("id", asset.id);

  // Now that its health is known, the asset can go on to auto-listing.
  const audited = await loadLibraryAsset(asset.id);
  if (audited && audited.status === "ready") await routeToAutoList(audited);

  return {
    health,
    issues: stored.map((item) => item.issue),
    repaired: stored.filter((item) => item.repaired).map((item) => item.issue),
  };
}

const SWEEP_BATCH_PER_ACCOUNT = 200;

/**
 * Queue audits for assets due a check. Runs on every worker tick; the batch
 * cap spreads a large library's sweep over many ticks instead of flooding the
 * queue at once.
 */
export async function scheduleAuditSweep(): Promise<number> {
  const { data: accounts } = await supabaseAdmin
    .from("agency_accounts")
    .select("user_id, audit_interval_hours")
    .eq("status", "active");

  let queued = 0;
  for (const account of accounts ?? []) {
    const cutoff = new Date(Date.now() - account.audit_interval_hours * 3_600_000).toISOString();
    const { data: due } = await supabaseAdmin
      .from("library_assets")
      .select("id")
      .eq("owner_id", account.user_id)
      .in("status", ["ready", "failed"])
      .or(`last_audited_at.is.null,last_audited_at.lt.${cutoff}`)
      .order("last_audited_at", { ascending: true, nullsFirst: true })
      .limit(SWEEP_BATCH_PER_ACCOUNT);

    if (due && due.length > 0) {
      queued += await enqueueJobs(
        due.map((row) => ({
          owner_id: account.user_id,
          kind: "audit" as const,
          library_asset_id: row.id,
        })),
      );
    }
  }
  return queued;
}
