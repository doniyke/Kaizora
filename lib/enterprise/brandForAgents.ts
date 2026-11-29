// The client's brand for the Remix Studio agent and Enhance. Kept apart from clients.ts so the studio
// doesn't load the Campaigns and library modules with it.

import { supabaseAdmin } from "@/lib/supabaseServer";
import { brandBrief, type BrandForAgent } from "@/lib/enterprise/clientRules";

/** The brand section for a project filed under a client; null when it has no client. Never throws. */
export async function brandBriefFor(ownerId: string, clientName: string | null | undefined): Promise<string | null> {
  if (!clientName) return null;
  try {
    const { data } = await supabaseAdmin
      .from("campaign_brands")
      .select("name, website, industry, description, audience, voice, colors, fonts, guidelines")
      .eq("owner_id", ownerId)
      .eq("name", clientName)
      .order("created_at")
      .limit(1)
      .maybeSingle();
    // A client without a record yet is still named, so the agent knows who the work is for.
    return brandBrief((data as BrandForAgent | null) ?? { name: clientName });
  } catch {
    return brandBrief({ name: clientName });
  }
}
