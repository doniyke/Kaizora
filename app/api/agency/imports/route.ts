import { NextRequest, NextResponse } from "next/server";
import { figmaFileKey } from "@/lib/agency/connectors/figma";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { normalizePickedFiles } from "@/lib/agency/connectors/pickedFiles";
import { kickWorker } from "@/lib/agency/kick";
import { createImport, listImports } from "@/lib/agency/library";

/** GET /api/agency/imports — recent imports with progress counters. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? 20);
  return NextResponse.json({ imports: await listImports(auth.userId, Number.isFinite(limit) ? limit : 20) });
}

/**
 * POST /api/agency/imports
 *
 * { source: "upload" }  — returns the import id; the browser then uploads
 *   into <user>/<import>/… and calls /api/agency/imports/<id>/files.
 * { source: "dropbox" | "s3", connector_id, location } — a folder path or
 *   key prefix; listing starts in the background straight away.
 * { source: "google_drive", connector_id, files } — the files the client
 *   chose in Google's Picker (drive.file can't reach inside a folder).
 *
 * Any of them can carry keep_private (client or NDA work, never listed) and
 * client_name / campaign_name, applied to every file in the import.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const source = body.source;
  if (!["upload", "google_drive", "dropbox", "s3", "figma"].includes(source)) {
    return NextResponse.json({ error: "Unknown import source." }, { status: 400 });
  }
  if (source !== "upload" && !isUuid(body.connector_id)) {
    return NextResponse.json({ error: "Choose a connected storage account." }, { status: 400 });
  }

  const location = typeof body.location === "string" ? body.location.trim().slice(0, 1000) : "";
  const label = typeof body.label === "string" ? body.label.trim().slice(0, 120) : "";

  const pickedFiles = source === "google_drive" ? normalizePickedFiles(body.files) : [];
  if (source === "google_drive" && pickedFiles.length === 0) {
    return NextResponse.json({ error: "Choose the files to import in Google Drive first." }, { status: 400 });
  }

  const sourceConfig =
    source === "google_drive"
      ? // Drive folder names aren't visible under drive.file, so the import's
        // name stands in as the files' folder (and becomes a folder tag).
        { files: pickedFiles, folder_path: label }
      : source === "dropbox"
        ? { path: location }
        : source === "s3"
          ? { prefix: location }
          : source === "figma"
            ? { file_url: location }
            : {};
  if (source === "figma" && !figmaFileKey(location)) {
    return NextResponse.json({ error: "Paste the link to a Figma file." }, { status: 400 });
  }

  try {
    const created = await createImport(auth.userId, {
      source,
      connectorId: source === "upload" ? null : body.connector_id,
      sourceConfig,
      label: label || null,
      keepPrivate: body.keep_private === true,
      clientName: body.client_name,
      campaignName: body.campaign_name,
    });
    if (source !== "upload") kickWorker();
    await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, {
      action: "library.imported",
      targetType: "import",
      targetId: (created as { id?: string }).id ?? null,
      client: typeof body.client_name === "string" && body.client_name.trim() ? body.client_name.trim() : null,
      detail: { summary: String(source) },
      ip: requestIp(req),
    });
    return NextResponse.json({ import: created });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
