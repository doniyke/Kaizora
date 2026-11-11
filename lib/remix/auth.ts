import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { parseBearerToken } from "@/lib/remix/bearer";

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

  return { userId: data.user.id };
}
