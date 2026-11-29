import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { requireAgencyAccount } from "@/lib/agency/access";
import { logActivity, requestIp } from "@/lib/enterprise/activity";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/agency/secrets";
import {
  isModelProvider,
  MODEL_PROVIDERS,
  testModelConnection,
} from "@/lib/ai/modelGateway";

async function loadRow(ownerId: string) {
  const { data } = await supabaseAdmin
    .from("enterprise_model_connections")
    .select("provider, model, base_url, api_key_encrypted, enabled, last_verified_at, last_error, updated_at")
    .eq("owner_id", ownerId)
    .maybeSingle();
  return data;
}

function publicView(row: Awaited<ReturnType<typeof loadRow>>) {
  if (!row) return null;
  let keyHint = "••••";
  try {
    keyHint = maskSecret(decryptSecret(row.api_key_encrypted));
  } catch {
    // An undecryptable key (rotated secret) still shows as set.
  }
  return {
    provider: row.provider,
    model: row.model,
    base_url: row.base_url,
    enabled: row.enabled,
    key_hint: keyHint,
    last_verified_at: row.last_verified_at,
    last_error: row.last_error,
    updated_at: row.updated_at,
  };
}

/** GET /api/agency/model — the connected model (key masked). KAIZORA's own models aren't named. */
export async function GET(req: NextRequest) {
  const auth = await requireAgencyAccount(req);
  if (!auth.ok) return auth.response;
  return NextResponse.json({
    connection: publicView(await loadRow(auth.userId)),
    providers: MODEL_PROVIDERS,
  });
}

/**
 * PUT /api/agency/model — connect (or change) the enterprise's own model.
 * Leaving api_key out keeps the saved key, so the model id can change
 * without pasting the key again. Every save is test-called first.
 */
export async function PUT(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const provider: unknown = body.provider;
  if (!isModelProvider(provider)) {
    return NextResponse.json({ error: "Choose a provider." }, { status: 400 });
  }
  const model = String(body.model ?? "").trim().slice(0, 200);
  if (!model) return NextResponse.json({ error: "Enter the model id." }, { status: 400 });

  const baseUrl = String(body.base_url ?? "").trim() || null;
  if (MODEL_PROVIDERS[provider].needsBaseUrl && !baseUrl) {
    return NextResponse.json({ error: "This provider needs its endpoint URL." }, { status: 400 });
  }
  if (baseUrl && !/^https:\/\//i.test(baseUrl)) {
    return NextResponse.json({ error: "The endpoint must be an https:// URL." }, { status: 400 });
  }

  const existing = await loadRow(auth.userId);
  const newKey = String(body.api_key ?? "").trim();
  let apiKey = newKey;
  if (!apiKey && existing) {
    try {
      apiKey = decryptSecret(existing.api_key_encrypted);
    } catch {
      apiKey = "";
    }
  }
  if (!apiKey) return NextResponse.json({ error: "Enter the API key." }, { status: 400 });

  const test = await testModelConnection({ provider, model, baseUrl, apiKey });
  if (!test.ok) {
    return NextResponse.json({ error: `The model didn't answer: ${test.error}` }, { status: 400 });
  }

  const { error } = await supabaseAdmin.from("enterprise_model_connections").upsert(
    {
      owner_id: auth.userId,
      provider,
      model,
      base_url: baseUrl,
      api_key_encrypted: encryptSecret(apiKey),
      enabled: body.enabled !== false,
      last_verified_at: new Date().toISOString(),
      last_error: null,
    },
    { onConflict: "owner_id" },
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, { action: "settings.model_changed", detail: { summary: "Connected its own AI model" }, ip: requestIp(req) });
  return NextResponse.json({ connection: publicView(await loadRow(auth.userId)) });
}

/** DELETE /api/agency/model — go back to Kaizora's default (Gemini). */
export async function DELETE(req: NextRequest) {
  const auth = await requireAgencyAccount(req, "manage");
  if (!auth.ok) return auth.response;
  await supabaseAdmin.from("enterprise_model_connections").delete().eq("owner_id", auth.userId);
  await logActivity(auth.userId, { id: auth.actor.userId, label: auth.actor.label }, { action: "settings.model_changed", detail: { summary: "Back to KAIZORA's default model" }, ip: requestIp(req) });
  return NextResponse.json({ ok: true });
}
