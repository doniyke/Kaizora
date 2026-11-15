import { NextResponse } from "next/server";
import { requireRemixUser } from "@/lib/remix/auth";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { isSuperadminEmail, isSuperadminRole } from "@/lib/superadmin";

export async function isSuperadminUserId(
  userId?: string | null,
): Promise<boolean> {
  if (!userId) return false;

  const [{ data: profile }, { data: userData }] = await Promise.all([
    supabaseAdmin.from("profiles").select("role").eq("id", userId).maybeSingle(),
    supabaseAdmin.auth.admin.getUserById(userId),
  ]);

  return (
    isSuperadminRole(profile?.role) ||
    isSuperadminEmail(userData?.user?.email)
  );
}

/**
 * Guard for routes that change prices, plans, discounts or subscriptions: the caller must be
 * signed in (bearer token) and be the superadmin. Returns the 401/403 response to send back,
 * or null when the caller may go on. Pages under /superadmin are hidden in the browser, but
 * their API routes are open to anyone who calls them, so each write checks here.
 */
export async function requireSuperadmin(req: Request): Promise<NextResponse | null> {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;
  if (!(await isSuperadminUserId(auth.userId))) {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }
  return null;
}
