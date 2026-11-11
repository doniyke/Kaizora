import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { getVersionMetadata } from "@/lib/remix/versions";

type Params = { params: Promise<{ id: string; versionId: string }> };

/** GET — the version's metadata JSON, as a download. Owner only. */
export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id, versionId } = await params;
    const metadata = await getVersionMetadata(auth.userId, id, versionId);
    return new NextResponse(JSON.stringify(metadata, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="kaizora-remix-${versionId.slice(0, 8)}-metadata.json"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
