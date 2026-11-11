// Face close-ups from a photo or a video frame (rules: faceCropRules.ts).
// Best-effort everywhere: no face, a checker hiccup or a bad box → null, and
// the caller carries on with the whole picture.
import sharp from "sharp";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { AI_MODELS } from "@/lib/ai/modelTiers";
import { FACE_BOX_PROMPT, FACE_CROP_SIZE, faceCropRect, parseFaceBox } from "@/lib/remix/faceCropRules";

/** Finding a box is simple work: the small, fast model does it. */
const FACE_BOX_MODEL = AI_MODELS.lite;

export async function faceCloseUp(image: Buffer, feature = "remix_face_crop"): Promise<Buffer | null> {
  try {
    // Upright first (phone photos carry a rotation flag), so the box and the crop agree.
    const upright = await sharp(image).rotate().toBuffer();
    const { width, height } = await sharp(upright).metadata();
    if (!width || !height) return null;
    // The box is on a 0–1000 scale, so a small copy is enough to find it.
    const preview = await sharp(upright).resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    const model = getGoogleAiClient().getGenerativeModel({ model: FACE_BOX_MODEL });
    const result = await model.generateContent({
      contents: [{ role: "user", parts: [{ inlineData: { mimeType: "image/jpeg", data: preview.toString("base64") } }, { text: FACE_BOX_PROMPT }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 200, responseMimeType: "application/json" },
    });
    logGeminiUsage(result, { feature, model: FACE_BOX_MODEL });
    const box = parseFaceBox(result.response.text());
    const rect = box && faceCropRect(box, width, height);
    if (!rect) return null;
    return await sharp(upright).extract(rect).resize(FACE_CROP_SIZE, FACE_CROP_SIZE, { fit: "cover" }).png().toBuffer();
  } catch (error) {
    console.error("[remix/face-crop] skipped", { message: (error as Error).message });
    return null;
  }
}
