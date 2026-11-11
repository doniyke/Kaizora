import { AI_MODELS } from "@/lib/ai/modelTiers";
import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@/lib/ai/gemini";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { requireRemixUser } from "@/lib/remix/auth";
import { authorizeRemixSource } from "@/lib/remix/rights";
import { FetchLimitError, fetchWithLimit, type LimitedDownload } from "@/lib/remix/safeFetch";

const genAI = getGoogleAiClient();
const MODEL = AI_MODELS.pro;
const MAX_REVERSE_IMAGE_BYTES = 20 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const auth = await requireRemixUser(req);
  if (auth.response) return auth.response;

  const { imageUrl, sourceAssetId } = await req.json().catch(() => ({}));

  // Same gate as generation: rights on the source asset, and a file that
  // belongs to it or to the caller — never an arbitrary URL.
  const access = await authorizeRemixSource(auth.userId, sourceAssetId, imageUrl);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  let image: LimitedDownload;
  try {
    image = await fetchWithLimit(imageUrl, MAX_REVERSE_IMAGE_BYTES);
  } catch (error) {
    const tooLarge = error instanceof FetchLimitError && error.failure === "too_large";
    return NextResponse.json(
      { error: tooLarge ? "Image is too large for AI Reverse." : "Could not load the image." },
      { status: tooLarge ? 413 : 502 },
    );
  }

  const mimeType = image.mime || "";
  if (!mimeType.startsWith("image/")) {
    return NextResponse.json(
      { error: "AI Reverse works on images only." },
      { status: 415 },
    );
  }

  try {
    const data = image.buffer.toString("base64");

    const model = genAI.getGenerativeModel({ model: MODEL });
    const result = await model.generateContent({
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType, data } },
            {
              text: "Look at this image and write a detailed prompt that would recreate it. Include: subject, style, lighting, colors, mood, composition, camera angle. Return ONLY the prompt, nothing else.",
            },
          ],
        },
      ],
      generationConfig: { maxOutputTokens: 300 },
    });
    logGeminiUsage(result, { feature: "ai_reverse", model: MODEL });
    return NextResponse.json({ description: result.response.text() });
  } catch {
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
