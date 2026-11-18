import { NextRequest, NextResponse } from "next/server";
import { AI_MODELS } from "@/lib/ai/modelTiers";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { userIdFromAuthHeader } from "@/lib/decisionLayerHistory";
import { buildIntakeExtractionPrompt, parseIntakeExtraction } from "@/lib/decisionLayerIntakeRules";

export const maxDuration = 30;

/**
 * POST /api/decision-layer/intake  { words }
 *
 * The Decision Layer's "just tell the agent" box: the creator's own words are read into the same
 * choices the start screen shows (goal, what it's becoming, blocker, quality bar, time), so they see
 * what the agent understood and can change it before the analysis. Nothing is charged: a short call
 * on the light model, signed-in creators only.
 */
export async function POST(req: NextRequest) {
  const userId = await userIdFromAuthHeader(req.headers.get("authorization"));
  if (!userId) return NextResponse.json({ error: "Sign in to use the Decision Layer." }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { words?: unknown };
  const words = typeof body.words === "string" ? body.words.trim() : "";
  if (words.length < 3) return NextResponse.json({ context: {} });

  try {
    const model = getGoogleAiClient().getGenerativeModel({
      model: AI_MODELS.lite,
      generationConfig: { temperature: 0, maxOutputTokens: 400, responseMimeType: "application/json" },
    });
    const result = await model.generateContent(buildIntakeExtractionPrompt(words));
    logGeminiUsage(result, { feature: "decision_layer_intake", model: AI_MODELS.lite });
    return NextResponse.json({ context: parseIntakeExtraction(result.response.text()) });
  } catch (error) {
    console.error("[decision-layer/intake] failed", { message: error instanceof Error ? error.message : String(error) });
    // The chips stay as the creator set them; the words still go to the analysis.
    return NextResponse.json({ context: {}, error: "The agent couldn't read that just now. Pick the chips instead, or analyze as it is." });
  }
}
