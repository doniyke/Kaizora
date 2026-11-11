import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { addSubjectAngles, deleteSubject } from "@/lib/remix/savedSubjects";

type Params = { params: Promise<{ subjectId: string }> };

/** PATCH { projectId, referenceIds } — add more photos (e.g. other angles). */
export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { subjectId } = await params;
    const body = await req.json().catch(() => ({}));
    return NextResponse.json({ success: true, subject: await addSubjectAngles(auth.userId, subjectId, body) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** DELETE — remove a saved character or product (projects that used it keep their references). */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { subjectId } = await params;
    await deleteSubject(auth.userId, subjectId);
    return NextResponse.json({ success: true });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
