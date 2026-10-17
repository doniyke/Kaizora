// The public share routes' request handling: who is visiting, and what HTTP
// status each link outcome gets.

import type { NextRequest } from "next/server";
import type { Visitor } from "@/lib/agency/collections";

export const SHARE_STATUS_CODES: Record<string, number> = {
  ok: 200,
  not_found: 404,
  revoked: 410,
  expired: 410,
  password_required: 401,
  wrong_password: 401,
  rate_limited: 429,
  not_allowed: 403,
};

export async function readShareRequest(req: NextRequest): Promise<{ visitor: Visitor; assetId: string | null }> {
  const body = await req.json().catch(() => ({}));
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return {
    visitor: {
      password: typeof body.password === "string" ? body.password.slice(0, 200) : null,
      ip: forwarded || req.headers.get("x-real-ip") || null,
      userAgent: req.headers.get("user-agent"),
    },
    assetId: typeof body.asset_id === "string" ? body.asset_id : null,
  };
}
