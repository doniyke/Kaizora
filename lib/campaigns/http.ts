// Shared bits for the campaign API routes: who is calling, and turning
// errors into answers the pages can show.

import { NextResponse } from "next/server";
import { WORKSPACE_HEADER, actForWorkspace } from "@/lib/enterprise/workspace";
import type { WorkspaceAccess, WorkspaceRole } from "@/lib/enterprise/teamRules";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { isUuid } from "@/lib/agency/access";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import { CampaignPaymentError } from "@/lib/campaigns/payments";

export type Caller =
  | {
      ok: true;
      /** Whose campaigns: the signed-in person, or the Enterprise workspace's owner they work for. */
      userId: string;
      email: string | null;
      /** The person acting (a teammate, when working for a workspace). */
      personId: string;
      /** Their role there: "owner" for their own account. */
      role: WorkspaceRole;
    }
  | { ok: false; response: NextResponse };

const THREAD_PATH = /^\/api\/campaigns\/[^/]+\/thread$/;
/** A decision on a delivered piece (approve, or ask for changes). */
const REVIEW_PATH = /^\/api\/campaigns\/[^/]+\/submissions\/[^/]+$/;

/** How much a brand-side request needs from a teammate: reading, posting in a thread, or changing things. */
export function campaignsAccess(method: string, pathname: string): WorkspaceAccess {
  const reading = method === "GET" || method === "HEAD";
  if (THREAD_PATH.test(pathname)) return reading ? "read" : "comment";
  if (REVIEW_PATH.test(pathname) && method === "POST") return "review";
  return reading && (pathname === "/api/campaigns" || pathname.startsWith("/api/campaigns/")) ? "read" : "create";
}

export async function requireUser(req: Request): Promise<Caller> {
  const token = req.headers.get("authorization")?.replace("Bearer ", "").trim();
  if (!token) return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { data } = await supabaseAdmin.auth.getUser(token);
  if (!data?.user) return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  // Working for an Enterprise workspace: its brands, campaigns, payments and social accounts. The creator
  // side (/api/creator/…) is always the signed-in person's own.
  const workspace = req.headers.get(WORKSPACE_HEADER);
  const pathname = new URL(req.url).pathname;
  const brandSide = pathname === "/api/campaigns" || pathname.startsWith("/api/campaigns/") || pathname === "/api/social" || pathname.startsWith("/api/social/");
  if (workspace && workspace !== data.user.id && brandSide) {
    const acting = await actForWorkspace(
      req,
      { id: data.user.id, email: data.user.email ?? null, token },
      workspace,
      "campaigns",
      campaignsAccess(req.method, pathname),
    );
    if (!acting.ok) return { ok: false, response: NextResponse.json({ error: acting.error, code: acting.code }, { status: acting.status }) };
    return { ok: true, userId: acting.ownerId, email: data.user.email ?? null, personId: data.user.id, role: acting.actor.role };
  }
  return { ok: true, userId: data.user.id, email: data.user.email ?? null, personId: data.user.id, role: "owner" };
}

export function notFound(message = "Not found."): NextResponse {
  return NextResponse.json({ error: message }, { status: 404 });
}

export function badRequest(message: string): NextResponse {
  return NextResponse.json({ error: message }, { status: 400 });
}

/** Known failures keep their message and status; anything else is logged and kept vague. */
export function errorResponse(error: unknown, label: string): NextResponse {
  if (error instanceof CampaignActionError || error instanceof CampaignPaymentError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error(`[campaigns/api] ${label}`, error);
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

export function validId(value: string | null | undefined): value is string {
  return isUuid(value);
}

export function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\r\n/g, "\n").trim().slice(0, max);
  return cleaned || null;
}
