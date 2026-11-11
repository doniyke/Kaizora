import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { createProject, latestBlankProject, projectErrorResponse } from "@/lib/remix/projects";
import { listProjectsForStudio } from "@/lib/remix/versions";
import { analyzeSoon } from "@/lib/remix/autoAnalysis";

// New references are analysed right after the response (lib/remix/autoAnalysis.ts).
export const maxDuration = 120;

/** GET /api/remix/projects — the signed-in creator's projects, newest first, with their latest result. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ success: true, projects: await listProjectsForStudio(auth.userId) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/**
 * POST /api/remix/projects — start a remix project.
 *   { source: "library", sourceAssetId }            remix-rights checked
 *   { source: "decision_layer", decisionLayer, rightsConfirmed: true }
 *   { source: "upload", title? }                    references added after
 *   { source: "upload", reuseBlank: true }          the studio: reopen the newest empty project, if any
 */
export async function POST(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    if (body?.source === "upload" && body?.reuseBlank === true && !body?.title) {
      const blank = await latestBlankProject(auth.userId);
      if (blank) return NextResponse.json({ success: true, project: blank, references: [], skipped: [] });
    }
    const result = await createProject(auth.userId, body ?? {});
    analyzeSoon(auth.userId, result.project.id, result.references.map((r) => r.id));
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
