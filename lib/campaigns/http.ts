// Shared bits for the campaign API routes: who is calling, and turning
// errors into answers the pages can show.

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { isUuid } from "@/lib/agency/access";
import { CampaignActionError } from "@/lib/campaigns/hiring";
import { CampaignPaymentError } from "@/lib/campaigns/payments";

export type Caller =
  | { ok: true; userId: string; email: string | null }
  | { ok: false; response: NextResponse };

export async function requireUser(req: Request): Promise<Caller> {
  const token = req.headers.get("authorization")?.replace("Bearer ", "").trim();
  if (!token) return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { data } = await supabaseAdmin.auth.getUser(token);
  if (!data?.user) return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  return { ok: true, userId: data.user.id, email: data.user.email ?? null };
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
