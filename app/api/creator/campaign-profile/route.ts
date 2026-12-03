import { resolveAssetMedia } from "@/lib/assetMedia";
import { getPlatformFeePercent } from "@/app/api/admin/platform-fee/route";
import { after, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { isNiche, isPlatform, RATE_KEYS, type RateKey } from "@/lib/campaigns/catalog";
import { lookAgainFor } from "@/lib/campaigns/agents";
import { loadCreatorProfile } from "@/lib/campaigns/data";
import { badRequest, errorResponse, readBody, requireUser, text } from "@/lib/campaigns/http";
import { creatorCards } from "@/lib/campaigns/views";

const FORMATS = new Set(["video", "image", "audio"]);
const MIN_RATE = 1_000;
const MAX_RATE = 10_000_000;

/** GET /api/creator/campaign-profile — the creator's campaign profile and the card brands see. */
export async function GET(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  try {
    const [profile, cards, { data: assets }, feePercent] = await Promise.all([
      loadCreatorProfile(caller.userId),
      creatorCards([caller.userId]),
      supabaseAdmin
        .from("assets")
        .select("id, title, content_type, thumbnail_path, storage_path")
        .eq("owner_id", caller.userId)
        .eq("is_public", true)
        .eq("moderation_status", "approved")
        .order("created_at", { ascending: false })
        .limit(60),
      getPlatformFeePercent(),
    ]);
    return NextResponse.json({
      profile,
      card: cards.get(caller.userId) ?? null,
      fee_percent: feePercent,
      portfolio_options: (assets ?? []).map((asset) => ({
        id: asset.id,
        title: asset.title,
        content_type: asset.content_type,
        media: resolveAssetMedia(asset),
      })),
    });
  } catch (error) {
    return errorResponse(error, "load campaign profile");
  }
}

function strings(value: unknown, keep: (item: string) => boolean, limit: number, max = 40): string[] {
  return Array.from(
    new Set((Array.isArray(value) ? value : []).filter((item): item is string => typeof item === "string").map((item) => item.trim().slice(0, max)).filter(keep)),
  ).slice(0, limit);
}

/** PUT /api/creator/campaign-profile — save it. Opening to briefs needs niches, platforms or formats, and rates. */
export async function PUT(req: Request) {
  const caller = await requireUser(req);
  if (!caller.ok) return caller.response;
  const body = await readBody(req);

  const rates: Partial<Record<RateKey, number>> = {};
  const rawRates = (body.rates && typeof body.rates === "object" ? body.rates : {}) as Record<string, unknown>;
  for (const key of Object.keys(RATE_KEYS) as RateKey[]) {
    const value = rawRates[key];
    if (value === null || value === undefined || value === "") continue;
    const cents = Math.round(Number(value));
    if (!Number.isFinite(cents) || cents < MIN_RATE || cents > MAX_RATE) {
      return badRequest(`${RATE_KEYS[key].label} rate has to be between $10 and $100,000.`);
    }
    rates[key] = cents;
  }

  const niches = strings(body.niches, isNiche, 8);
  const platforms = strings(body.platforms, isPlatform, 3);
  const formats = strings(body.formats, (item) => FORMATS.has(item), 3);
  const open = body.open_to_briefs === true;
  if (open) {
    if (niches.length === 0) return badRequest("Pick at least one niche before opening to briefs.");
    if (Object.keys(rates).length === 0) return badRequest("Add at least one rate before opening to briefs.");
  }

  const handles: Record<string, string> = {};
  const rawHandles = (body.social_handles && typeof body.social_handles === "object" ? body.social_handles : {}) as Record<string, unknown>;
  for (const platform of ["instagram", "tiktok", "youtube"]) {
    const handle = text(rawHandles[platform], 60);
    if (handle) handles[platform] = handle;
  }

  try {
    // Portfolio: only the creator's own, public, approved listings.
    const wanted = strings(body.portfolio_asset_ids, (item) => /^[0-9a-f-]{36}$/i.test(item), 6, 36);
    const { data: owned } = wanted.length
      ? await supabaseAdmin
          .from("assets")
          .select("id")
          .in("id", wanted)
          .eq("owner_id", caller.userId)
          .eq("is_public", true)
          .eq("moderation_status", "approved")
      : { data: [] };
    const ownedIds = new Set((owned ?? []).map((asset) => asset.id as string));

    const minimum = Math.max(0, Math.round(Number(body.minimum_cents ?? 0)) || 0);
    const flexibility = Math.min(50, Math.max(0, Math.round(Number(body.flexibility_percent ?? 10)) || 0));
    const turnaround = Math.min(90, Math.max(1, Math.round(Number(body.turnaround_days ?? 7)) || 7));

    const { data, error } = await supabaseAdmin
      .from("creator_campaign_profiles")
      .upsert(
        {
          user_id: caller.userId,
          open_to_briefs: open,
          kind: body.kind === "studio" ? "studio" : "individual",
          headline: text(body.headline, 140),
          bio: text(body.bio, 600),
          niches,
          platforms,
          formats,
          rates,
          minimum_cents: Math.min(minimum, MAX_RATE),
          flexibility_percent: flexibility,
          agent_can_accept: body.agent_can_accept === true,
          turnaround_days: turnaround,
          languages: strings(body.languages, (item) => item.length > 0, 6, 30),
          location: text(body.location, 80),
          portfolio_asset_ids: wanted.filter((id) => ownedIds.has(id)),
          social_handles: handles,
        },
        { onConflict: "user_id" },
      )
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    // Campaigns that found nobody don't wait for tomorrow's look.
    if (open) after(() => lookAgainFor(caller.userId).catch((err) => console.error("[campaigns/look again]", err)));
    const cards = await creatorCards([caller.userId]);
    return NextResponse.json({ profile: data, card: cards.get(caller.userId) ?? null });
  } catch (error) {
    return errorResponse(error, "save campaign profile");
  }
}
