import { AI_MODELS } from "@/lib/ai/modelTiers";
import { NextRequest, NextResponse } from "next/server";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { requireRemixUser } from "@/lib/remix/auth";

const genAI = getGoogleAiClient();
const MODEL = AI_MODELS.pro;

export async function POST(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  const { prompt, mode } = await req.json();

  try {
    const sys = `You are an expert AI image/video/audio prompt engineer. The user is in "${mode}" mode. Take their rough idea and return a single enhanced, detailed, professional prompt. Return ONLY the prompt, nothing else.`;
    const model = genAI.getGenerativeModel({
      model: MODEL,
      systemInstruction: sys,
    });
    const result = await model.generateContent({
      contents: [
        {
          role: "user",
          parts: [{ text: prompt || "Generate a creative prompt for me" }],
        },
      ],
      generationConfig: { maxOutputTokens: 200 },
    });
    logGeminiUsage(result, { feature: "ai_suggest", model: MODEL });
    return NextResponse.json({ suggestion: result.response.text() });
  } catch {
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
