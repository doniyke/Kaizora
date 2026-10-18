import { NextRequest, NextResponse } from "next/server";
import { isUuid, requireAgencyAccount } from "@/lib/agency/access";
import { kickWorker } from "@/lib/agency/kick";
import { registerUploads, type UploadedFile } from "@/lib/agency/library";

const MAX_FILES_PER_CALL = 1000;

/**
 * POST /api/agency/imports/:id/files
 *
 * The browser has finished uploading these files (over TUS) into the
 * import's folder; queue them for ingest. Archives are unpacked, everything
 * else is fingerprinted, de-duplicated and analyzed.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;

  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Import not found." }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const files = Array.isArray(body.files) ? (body.files as UploadedFile[]).slice(0, MAX_FILES_PER_CALL) : [];
  if (files.length === 0) return NextResponse.json({ error: "No files given." }, { status: 400 });

  try {
    const queued = await registerUploads(auth.userId, id, files);
    if (queued > 0) kickWorker();
    return NextResponse.json({ queued });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 404 });
  }
}
