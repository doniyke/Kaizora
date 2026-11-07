import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { SUPERADMIN_EMAIL } from "@/lib/superadmin";
import { forgetSavedModels, tierStatuses } from "@/lib/ai/modelSettings";
import { testModel } from "@/lib/ai/modelTest";
import { isValidModelId, MODEL_TIERS, modelSettingKey, type ModelTier } from "@/lib/ai/modelTiers";
import { getGoogleAiProviderDebugLabel } from "@/lib/ai/provider";

// A slow model can take a while to answer the test call.
export const maxDuration = 120;

async function requireSuperadmin(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token) return null;

  const { data } = await supabaseAdmin.auth.getUser(token);
  if (!data?.user || data.user.email !== SUPERADMIN_EMAIL) return null;
  return data.user;
}

// GET — the model each tier runs on, and which Google API it goes through.
export async function GET(req: NextRequest) {
  if (!(await requireSuperadmin(req))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { tiers, error } = await tierStatuses();
  return NextResponse.json({ tiers, provider: getGoogleAiProviderDebugLabel(), db_error: error });
}

// POST { tier, model } — a real test call first; only a model that passes is saved.
export async function POST(req: NextRequest) {
  const user = await requireSuperadmin(req);
  if (!user) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await req.json().catch(() => null);
  const tier = body?.tier as ModelTier;
  const model = typeof body?.model === "string" ? body.model.trim() : "";
  if (!Object.hasOwn(MODEL_TIERS, tier)) {
    return NextResponse.json({ error: "Unknown tier." }, { status: 400 });
  }
  if (!isValidModelId(model)) {
    return NextResponse.json({ error: "That isn't a valid model ID. It should look like gemini-4-argon." }, { status: 400 });
  }

  const test = await testModel(model, user.id);
  if (!test.ok) {
    return NextResponse.json(
      { error: `${model} failed its test call, so nothing changed.`, details: test.error },
      { status: 422 },
    );
  }

  const { error } = await supabaseAdmin.from("platform_settings").upsert(
    { key: modelSettingKey(tier), value_text: model, updated_at: new Date().toISOString() },
    { onConflict: "key" },
  );
  if (error) {
    return NextResponse.json({ error: "The model passed but couldn't be saved.", details: error.message }, { status: 500 });
  }
  forgetSavedModels();

  const { tiers } = await tierStatuses();
  return NextResponse.json({ tiers, test_ms: test.ms });
}
