import { NextResponse } from "next/server";
import { addToTeam, removeFromTeam } from "@/lib/campaigns/creatorNetwork";
import { listTeam } from "@/lib/campaigns/trust";
import { TEAM_NOTE_MAX } from "@/lib/campaigns/directoryRules";
import { badRequest, errorResponse, readBody, requireUser, text, validId } from "@/lib/campaigns/http";

/** GET /api/campaigns/team — the caller's own creators ("My creators"): ids and notes. */
export async function GET(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  try {
    const members = await listTeam(caller.userId);
    return NextResponse.json({ members, count: members.length });
  } catch (error) {
    return errorResponse(error, "list team");
  }
}

/** POST /api/campaigns/team — { creator_id, note? }: add a creator, or change their note. */
export async function POST(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const body = await readBody(req);
  const creatorId = String(body.creator_id ?? "");
  if (!validId(creatorId)) return badRequest("Choose a creator.");
  try {
    await addToTeam(caller.userId, creatorId, text(body.note, TEAM_NOTE_MAX));
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "add to team");
  }
}

/** DELETE /api/campaigns/team — { creator_id }: take a creator off the team. */
export async function DELETE(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const body = await readBody(req);
  const creatorId = String(body.creator_id ?? "");
  if (!validId(creatorId)) return badRequest("Choose a creator.");
  try {
    await removeFromTeam(caller.userId, creatorId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "remove from team");
  }
}
