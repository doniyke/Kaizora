import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { createSubject, listSubjects } from "@/lib/remix/savedSubjects";

/** GET — the creator's saved characters and products. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ success: true, subjects: await listSubjects(auth.userId) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** POST { projectId, referenceIds: [1-5 image references], name, kind? } — save them as one character or product. */
export async function POST(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const body = await req.json().catch(() => ({}));
    return NextResponse.json({ success: true, subject: await createSubject(auth.userId, body) }, { status: 201 });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
