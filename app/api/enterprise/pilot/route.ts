import { NextRequest, NextResponse } from "next/server";
import { sessionUser } from "@/lib/enterprise/workspace";
import { PilotError, fulfillPilot, startPilotCheckout } from "@/lib/enterprise/pilot";
import { appBaseUrl } from "@/lib/agency/connectors/types";

function failed(error: unknown, label: string) {
  if (error instanceof PilotError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error(`[enterprise/pilot] ${label}`, error);
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

/** POST /api/enterprise/pilot { tier, organization_name? }: a Stripe Checkout page for the paid pilot. */
export async function POST(req: NextRequest) {
  const user = await sessionUser(req);
  if (!user) return NextResponse.json({ error: "Sign in to start a pilot." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const organization = typeof body.organization_name === "string" ? body.organization_name.trim() : null;
  // The page's own address, so staging returns to staging.
  const origin = req.headers.get("origin");
  const base = origin && /^https?:\/\/[^/]+$/.test(origin) ? origin : appBaseUrl();
  try {
    return NextResponse.json(await startPilotCheckout(user, body.tier, organization || null, base));
  } catch (error) {
    return failed(error, "checkout");
  }
}

/** GET /api/enterprise/pilot?session_id=…: back from Checkout. Switches the pilot on if the webhook hasn't yet. */
export async function GET(req: NextRequest) {
  const user = await sessionUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sessionId = req.nextUrl.searchParams.get("session_id") ?? "";
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return NextResponse.json({ error: "That isn't a pilot payment." }, { status: 400 });
  try {
    const result = await fulfillPilot(sessionId, user.id);
    if (!result) return NextResponse.json({ error: "That isn't a pilot payment." }, { status: 400 });
    return NextResponse.json({ pilot: { tier: result.tier.key, name: result.tier.name, ends_at: result.ends_at, seats: result.tier.seats, credits: result.tier.credits } });
  } catch (error) {
    return failed(error, "confirm");
  }
}
