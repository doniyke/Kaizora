import { NextResponse } from "next/server";
import { requireSuperadmin } from "@/lib/superadminServer";
import { liveCounts, loadShowcase, saveShowcase, showcaseUploadTarget } from "@/lib/enterprise/showcase";
import { cleanShowcase } from "@/lib/enterprise/showcaseRules";

/** GET /api/admin/enterprise-showcase — what's saved, and the live numbers as they are now. */
export async function GET(req: Request) {
  const refused = await requireSuperadmin(req);
  if (refused) return refused;
  try {
    const [showcase, counts] = await Promise.all([loadShowcase(), liveCounts().catch(() => null)]);
    return NextResponse.json({ showcase, counts });
  } catch (error) {
    console.error("[admin/enterprise-showcase] load", error);
    return NextResponse.json({ error: "Couldn't load the showcase." }, { status: 500 });
  }
}

/** PUT /api/admin/enterprise-showcase — save the whole showcase. */
export async function PUT(req: Request) {
  const refused = await requireSuperadmin(req);
  if (refused) return refused;
  const result = cleanShowcase(await req.json().catch(() => null));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  try {
    await saveShowcase(result.showcase);
    return NextResponse.json({ showcase: result.showcase });
  } catch (error) {
    console.error("[admin/enterprise-showcase] save", error);
    return NextResponse.json({ error: "Couldn't save. Please try again." }, { status: 500 });
  }
}

/** POST /api/admin/enterprise-showcase — { file_name }: where to upload a logo, poster or video. */
export async function POST(req: Request) {
  const refused = await requireSuperadmin(req);
  if (refused) return refused;
  const body = (await req.json().catch(() => ({}))) as { file_name?: unknown };
  try {
    const target = typeof body.file_name === "string" ? await showcaseUploadTarget(body.file_name) : null;
    if (!target) return NextResponse.json({ error: "Upload a PNG, JPG or WebP picture, or an MP4, WebM or MOV video." }, { status: 400 });
    return NextResponse.json(target);
  } catch (error) {
    console.error("[admin/enterprise-showcase] upload", error);
    return NextResponse.json({ error: "Couldn't start the upload. Please try again." }, { status: 500 });
  }
}
