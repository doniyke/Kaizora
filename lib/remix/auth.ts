import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { parseBearerToken } from "@/lib/remix/bearer";
import { WORKSPACE_HEADER, actForWorkspace } from "@/lib/enterprise/workspace";

export type RemixAuthResult =
  | { userId: string; response?: undefined }
  | { userId?: undefined; response: NextResponse };

/**
 * The signed-in caller of a Remix Studio route, verified from the bearer token.
 *
 * Remix routes spend provider money and credits, so the user id always comes
 * from the verified session — never from the request body. When there is no
 * valid session, `response` is a 401 to return as-is.
 */
function studioPath(req: Request): boolean {
  return new URL(req.url).pathname.startsWith("/api/remix/");
}

export async function requireRemixUser(req: Request): Promise<RemixAuthResult> {
  const token = parseBearerToken(req.headers.get("authorization"));
  if (!token) {
    return {
      response: NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401 },
      ),
    };
  }

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) {
    return {
      response: NextResponse.json(
        { success: false, error: "Your session has expired. Please sign in again." },
        { status: 401 },
      ),
    };
  }

  // Working for an Enterprise workspace (a teammate in its Studio): its projects and its credits. Only on the
  // Studio's own routes: everything else that identifies the caller this way (the superadmin check, the
  // creator tools) always gets the signed-in person, never the workspace's owner.
  const workspace = req.headers.get(WORKSPACE_HEADER);
  if (workspace && workspace !== data.user.id && studioPath(req)) {
    const acting = await actForWorkspace(req, { id: data.user.id, email: data.user.email ?? null, token }, workspace, "studio");
    if (!acting.ok) {
      return { response: NextResponse.json({ success: false, error: acting.error, code: acting.code }, { status: acting.status }) };
    }
    return { userId: acting.ownerId };
  }

  return { userId: data.user.id };
}
