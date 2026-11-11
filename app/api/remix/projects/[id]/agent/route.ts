import { NextRequest, NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { projectErrorResponse } from "@/lib/remix/projects";
import { agentChatInfo, agentChatReply } from "@/lib/remix/agentChat";

// Loads the project's images (and up to 3 video frames), then may use tools (plan and price, free crops) before answering.
export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

/** GET — the price of one assistant message. */
export async function GET(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  return NextResponse.json({ success: true, ...(await agentChatInfo()) });
}

/** POST { messages, versionId? } — one reply; it may set up and price work (cards to confirm) and run free follow-ups. Never spends. */
export async function POST(req: NextRequest, { params }: Params) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    return NextResponse.json({ success: true, ...(await agentChatReply(auth.userId, id, body)) });
  } catch (error) {
    const { body, status } = projectErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
