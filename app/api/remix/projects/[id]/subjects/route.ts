import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { addSubjectToProject } from "@/lib/remix/savedSubjects";
import { analyzeSoon } from "@/lib/remix/autoAnalysis";

// New references are analysed right after the response (lib/remix/autoAnalysis.ts).
export const maxDuration = 120;

/** POST { subjectId } — add a saved character or product to this project as ready references. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const { pendingIds, ...result } = await addSubjectToProject(auth.userId, id, body?.subjectId);
    // Photos saved with their analysis are ready; any without one are analysed now.
    analyzeSoon(auth.userId, id, pendingIds);
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
