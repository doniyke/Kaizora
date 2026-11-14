import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { deletePrompt, renamePrompt } from "@/lib/remix/promptHistory";

type Params = { params: Promise<{ promptId: string }> };

/** PATCH /api/remix/prompts/[promptId] — { label }: rename a saved prompt. */
export async function PATCH(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { promptId } = await params;
    const body = await req.json().catch(() => ({}));
    return NextResponse.json({ success: true, prompt: await renamePrompt(auth.userId, promptId, body?.label) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}

/** DELETE /api/remix/prompts/[promptId] — remove a prompt from the history. */
export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  try {
    const { promptId } = await params;
    await deletePrompt(auth.userId, promptId);
    return NextResponse.json({ success: true });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
