import { NextResponse } from "next/server";
import { createOAuthState } from "@/lib/agency/oauthState";
import { derivedSigningKey } from "@/lib/agency/secrets";
import { isPlatform } from "@/lib/campaigns/catalog";
import { requireUser } from "@/lib/campaigns/http";
import { SOCIAL_PROVIDERS } from "@/lib/campaigns/social";

/**
 * POST /api/social/:platform/start — the platform's consent URL. Called with
 * the bearer token; the signed state carries who is connecting through the
 * redirect round trip.
 */
export async function POST(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const { platform } = await params;
  if (!isPlatform(platform)) return NextResponse.json({ error: "Unknown platform." }, { status: 404 });
  const provider = SOCIAL_PROVIDERS[platform];
  if (!provider.configured()) {
    return NextResponse.json({ error: `${provider.label} posting isn't set up on KAIZORA yet.` }, { status: 503 });
  }
  const state = createOAuthState(caller.userId, platform, derivedSigningKey("oauth-state"));
  return NextResponse.json({ url: provider.authorizeUrl(state) });
}
