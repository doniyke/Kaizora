import { AI_MODELS } from "@/lib/ai/modelTiers";
import { NextRequest, NextResponse } from "next/server";
import { THINKING_MODEL_MAX_OUTPUT_TOKENS } from "@/lib/ai/gemini";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";
import { taxonomyForPrompt } from "@/lib/marketplaceCategories";

const MODEL = AI_MODELS.pro;

// Every prompt below picks its category from the live marketplace taxonomy, so
// categories added to lib/marketplaceCategories flow through to AI suggestions
// without touching this file.
const CATEGORY_RULES =
  'Pick the single best-fitting category slug. If that category lists ' +
  'subcategories, also pick the best-fitting subcategory slug from under it; ' +
  'if it lists none, return an empty string for "subcategory". Never invent ' +
  'a slug that is not listed.';
/** A frame sent with a video is small; a bigger picture is left out. */
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const genAI = getGoogleAiClient();
const geminiModel = genAI.getGenerativeModel({ model: MODEL });

function parseModelJson(rawContent: string) {
  const cleaned = rawContent
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  const attempts = [rawContent, cleaned];
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");

  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    attempts.push(cleaned.slice(firstBrace, lastBrace + 1));
  }

  let lastError: unknown = null;

  for (const attempt of attempts) {
    try {
      return JSON.parse(attempt);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to parse model JSON response");
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File;
    const contentType = formData.get("contentType") as string;

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    const fileType = file.type;
    const fileName = file.name;
    const fileSize = file.size;

    console.log("Analyzing file:", fileName, "Type:", fileType);

    let messageContent: any[] = [];

    // ===== IMAGES - AI CAN SEE =====
    if (fileType.startsWith("image/")) {
      const bytes = await file.arrayBuffer();
      const buffer = Buffer.from(bytes);
      const base64 = buffer.toString("base64");
      const dataUrl = `data:${fileType};base64,${base64}`;

      messageContent = [
        {
          type: "text",
          text: `You are analyzing an image asset for the KAIZORA marketplace. Look at this image carefully and provide detailed analysis.

File: ${fileName}
Size: ${(fileSize / 1024).toFixed(2)} KB

KAIZORA CATEGORIES FOR IMAGES:
${taxonomyForPrompt("image")}

${CATEGORY_RULES}

Analyze the image and provide JSON with:
{
  "title": "descriptive title based on what you see (max 60 chars)",
  "description": "detailed description of the image content, colors, composition, subjects, mood (150-200 words)",
  "contentType": "image",
  "category": "exact-category-slug-from-list-above",
  "subcategory": "exact-subcategory-slug-from-that-category, or \"\" if it has none",
  "suggestedPrice": number (1-100 based on quality, resolution, commercial value),
  "tags": ["tag1", "tag2", "tag3", "tag4", "tag5"] (relevant keywords),
  "qualityScore": number 1-10 (clarity, composition, lighting, resolution),
  "recommendations": ["improvement 1", "improvement 2", "use case 1", "use case 2"]
}

Respond ONLY with valid JSON.`,
        },
        {
          type: "image_url",
          image_url: { url: dataUrl },
        },
      ];
    }

    // ===== PDFs - GEMINI READS FULL CONTENT =====
    else if (fileType === "application/pdf") {
      try {
        const bytes = await file.arrayBuffer();
        const buffer = Buffer.from(bytes);
        const base64 = buffer.toString("base64");

        const pdfPrompt = `You are analyzing a PDF document for the KAIZORA marketplace. Read this PDF carefully and provide detailed analysis.

File: ${fileName}
Size: ${(fileSize / 1024).toFixed(2)} KB

KAIZORA CATEGORIES FOR TEXT & DOCUMENTS:
${taxonomyForPrompt("text")}

${CATEGORY_RULES}

Based on the actual PDF content, provide JSON with:
{
  "title": "descriptive title based on what you read (max 60 chars)",
  "description": "detailed description of what this PDF contains, its purpose, structure, and value (150-200 words)",
  "contentType": "text",
  "category": "exact-category-slug-from-list-above",
  "subcategory": "exact-subcategory-slug-from-that-category, or \"\" if it has none",
  "suggestedPrice": number (5-75 based on content quality, depth, and usefulness),
  "tags": ["pdf", "tag2", "tag3", "tag4", "tag5"] (relevant keywords from actual content),
  "qualityScore": number 1-10 (content quality, formatting, depth, usefulness),
  "recommendations": ["improvement 1", "use case 1", "formatting tip", "value-add suggestion"]
}

Respond ONLY with valid JSON.`;

        const geminiRes = await geminiModel.generateContent({
          contents: [{
            role: "user",
            parts: [
              { text: pdfPrompt },
              { inlineData: { mimeType: "application/pdf", data: base64 } },
            ],
          }],
          generationConfig: { temperature: 0.5, responseMimeType: "application/json" },
        });
        logGeminiUsage(geminiRes, { feature: "analyze_asset_pdf", model: AI_MODELS.pro });

        const geminiContent = geminiRes.response.text();
        console.log("Gemini PDF Response:", geminiContent);

        const suggestions = parseModelJson(geminiContent || "{}");
        return NextResponse.json(suggestions);
      } catch (pdfError) {
        console.error("Gemini PDF analysis failed, falling back to metadata:", pdfError);
        messageContent = [
          {
            type: "text",
            text: `You are analyzing a PDF document. Full content analysis failed, use metadata only.

File: ${fileName}
Size: ${(fileSize / 1024).toFixed(2)} KB

Provide JSON with suggestions based on filename and size:
{
  "title": "descriptive title based on filename (max 60 chars)",
  "description": "professional description for a PDF document (150-200 words)",
  "contentType": "text",
  "suggestedPrice": number (5-50 based on file size - larger = more valuable),
  "tags": ["pdf", "document", "tag3", "tag4", "tag5"] (relevant keywords from filename),
  "qualityScore": number 1-10 (estimate based on file size),
  "recommendations": ["add preview images", "create summary", "optimize file size", "add metadata"]
}

Respond ONLY with valid JSON.`,
          },
        ];
      }
    }

    // ===== AUDIO - GEMINI LISTENS DIRECTLY (no Whisper) =====
    else if (fileType.startsWith("audio/")) {
      const extension = fileName.split(".").pop()?.toLowerCase();

      try {
        const bytes = await file.arrayBuffer();
        const buffer = Buffer.from(bytes);
        const base64Audio = buffer.toString("base64");

        // Gemini accepts audio inline — analyze content directly.
        const audioPrompt = `You are analyzing an audio file for the KAIZORA marketplace. Listen to the audio content carefully.

File: ${fileName}
Format: ${extension?.toUpperCase()}
Size: ${(fileSize / (1024 * 1024)).toFixed(2)} MB
Duration: ~${Math.round(fileSize / 16000)} seconds (estimate)

KAIZORA CATEGORIES FOR AUDIO:
${taxonomyForPrompt("audio")}

${CATEGORY_RULES}

Based on what you hear, provide JSON with:
{
  "title": "descriptive title based on audio content (max 60 chars)",
  "description": "detailed description of what this audio contains, topics discussed, tone, quality (150-200 words)",
  "contentType": "audio",
  "category": "exact-category-slug-from-list-above",
  "subcategory": "exact-subcategory-slug-from-that-category, or \"\" if it has none",
  "suggestedPrice": number (10-75),
  "tags": ["audio", "tag2", "tag3", "tag4", "tag5"],
  "qualityScore": number 1-10,
  "recommendations": ["improvement 1", "use case 1", "distribution tip", "content suggestion"]
}

Respond ONLY with valid JSON.`;

        const audioResult = await geminiModel.generateContent({
          contents: [
            {
              role: "user",
              parts: [
                { text: audioPrompt },
                { inlineData: { mimeType: fileType, data: base64Audio } },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.5,
            responseMimeType: "application/json",
          },
        });
        logGeminiUsage(audioResult, {
          feature: "analyze_asset_audio",
          model: MODEL,
        });
        return NextResponse.json(JSON.parse(audioResult.response.text()));
      } catch (audioError) {
        console.error("Audio analysis failed:", audioError);
        messageContent = [
          {
            type: "text",
            text: `Audio analysis failed. Analyzing metadata only.

File: ${fileName}
Format: ${extension?.toUpperCase()}
Size: ${(fileSize / (1024 * 1024)).toFixed(2)} MB

KAIZORA CATEGORIES FOR AUDIO:
${taxonomyForPrompt("audio")}

${CATEGORY_RULES}

Based on the audio transcription, provide JSON with:
{
  "title": "descriptive title based on audio content (max 60 chars)",
  "description": "detailed description of what this audio contains, topics discussed, tone, quality (150-200 words)",
  "contentType": "audio",
  "category": "exact-category-slug-from-list-above",
  "subcategory": "exact-subcategory-slug-from-that-category, or \"\" if it has none",
  "suggestedPrice": number (10-75 based on content quality, usefulness, length),
  "tags": ["audio", "tag2", "tag3", "tag4", "tag5"] (relevant keywords from content),
  "qualityScore": number 1-10 (content quality, clarity, usefulness),
  "recommendations": ["improvement 1", "use case 1", "distribution tip", "content suggestion"]
}

Respond ONLY with valid JSON.`,
          },
        ];
      }
    }
    // ===== TEXT/CODE - AI CAN READ =====
    else if (
      fileType.startsWith("text/") ||
      fileType === "application/json" ||
      fileName.endsWith(".js") ||
      fileName.endsWith(".jsx") ||
      fileName.endsWith(".py") ||
      fileName.endsWith(".ts") ||
      fileName.endsWith(".tsx") ||
      fileName.endsWith(".jsx") ||
      fileName.endsWith(".md") ||
      fileName.endsWith(".css") ||
      fileName.endsWith(".html") ||
      fileName.endsWith(".xml") ||
      fileName.endsWith(".yml") ||
      fileName.endsWith(".yaml") ||
      fileName.endsWith(".json")
    ) {
      const textContent = await file.text();
      const preview = textContent.substring(0, 5000);
      const extension = fileName.split(".").pop()?.toLowerCase();

      messageContent = [
        {
          type: "text",
          text: `You are analyzing a text/code file. Read this content carefully.

File: ${fileName}
Extension: .${extension}
Size: ${(fileSize / 1024).toFixed(2)} KB
Lines: ~${textContent.split("\n").length}

CONTENT:
\`\`\`${extension}
${preview}
${textContent.length > 5000 ? "\n... (content continues)" : ""}
\`\`\`

Analyze the code/text and provide JSON with:
{
  "title": "descriptive title based on content (max 60 chars)",
  "description": "detailed explanation of what this code/text does, its purpose, quality (150-200 words)",
  "contentType": "${
    extension === "md" || extension === "txt" ? "text" : "code"
  }",
  "suggestedPrice": number (5-75 based on complexity, usefulness, documentation),
  "tags": ["language/framework", "tag2", "tag3", "tag4", "tag5"] (tech stack, purpose),
  "qualityScore": number 1-10 (code quality, readability, best practices, documentation),
  "recommendations": ["improvement 1", "best practice 1", "use case 1", "optimization tip"]
}

Respond ONLY with valid JSON.`,
        },
      ];
    }
    // ===== VIDEOS - AI SEES A FRAME OF IT =====
    else if (fileType.startsWith("video/")) {
      const extension = fileName.split(".").pop()?.toLowerCase();
      const frame = formData.get("frame");
      const framePart =
        frame instanceof File && frame.type.startsWith("image/") && frame.size <= MAX_FRAME_BYTES
          ? [{ type: "image_url", image_url: { url: `data:${frame.type};base64,${Buffer.from(await frame.arrayBuffer()).toString("base64")}` } }]
          : [];
      const seen = framePart.length > 0;

      messageContent = [
        {
          type: "text",
          text: `You are analyzing a video file for the KAIZORA marketplace.

File: ${fileName}
Format: ${extension?.toUpperCase()}
Size: ${(fileSize / (1024 * 1024)).toFixed(2)} MB

${seen ? "The picture is the video's opening frame. Describe what it shows: the subject, setting, look and mood. Do not invent action, speech or scenes you cannot see.\n\n" : ""}KAIZORA CATEGORIES FOR VIDEO (pick based on ${seen ? "the picture" : "filename and format"}):
${taxonomyForPrompt("video")}

${CATEGORY_RULES}

Provide JSON with:
{
  "title": "descriptive title for this video (max 60 chars)",
  "description": "description of this video for a buyer, based on ${seen ? "the picture" : "filename and format"} (${seen ? "60-120" : "100-150"} words)",
  "contentType": "video",
  "category": "exact-category-slug-from-list-above",
  "subcategory": "exact-subcategory-slug-from-that-category, or \"\" if it has none",
  "suggestedPrice": number (10-100, larger files = higher quality = higher price),
  "tags": ["tag1", "tag2", "tag3", "tag4", "tag5"] (video, format, likely content),
  "qualityScore": number 1-10 (estimate: file size and format quality),
  "recommendations": ["encoding tip", "use case 1", "distribution tip", "optimization tip"]
}

Respond ONLY with valid JSON.`,
        },
        ...framePart,
      ];
    }
    // ===== OTHER FILES =====
    else {
      messageContent = [
        {
          type: "text",
          text: `You are analyzing a file.

File: ${fileName}
Type: ${fileType}
Size: ${(fileSize / 1024).toFixed(2)} KB

Provide JSON with generic suggestions:
{
  "title": "title based on filename (max 60 chars)",
  "description": "generic description for this file type (100 words)",
  "contentType": "other",
  "suggestedPrice": number (5-30),
  "tags": ["file-type", "tag2", "tag3"],
  "qualityScore": 6,
  "recommendations": ["tip 1", "tip 2", "use case"]
}

Respond ONLY with valid JSON.`,
        },
      ];
    }

    // Convert OpenAI-style messageContent to Gemini parts.
    const geminiParts: any[] = messageContent.map((c: any) => {
      if (c.type === "text") return { text: c.text };
      if (c.type === "image_url") {
        // c.image_url.url is data:<mime>;base64,<data>
        const url = c.image_url?.url || "";
        const m = url.match(/^data:([^;]+);base64,(.+)$/);
        if (m) return { inlineData: { mimeType: m[1], data: m[2] } };
      }
      return { text: "" };
    });

    const result = await geminiModel.generateContent({
      contents: [{ role: "user", parts: geminiParts }],
      generationConfig: {
        temperature: 0.7,
        // Its thinking counts too: at 1,500 it thought until the limit, wrote nothing, and the page showed an
        // empty panel whose Apply All blanked the form (Charles's recording, 2026-11-30).
        maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS,
        responseMimeType: "application/json",
      },
    });
    logGeminiUsage(result, { feature: "analyze_asset", model: MODEL });

    const suggestions = parseModelJson(result.response.text());
    if (!suggestions?.title && !suggestions?.description) throw new Error("The model returned no suggestions.");
    return NextResponse.json(suggestions);
  } catch (error: any) {
    console.error("AI Analysis Error:", error);
    return NextResponse.json(
      {
        error: "Analysis failed",
        message: error.message,
        title: "Error analyzing file",
        description: "Please fill in details manually.",
        contentType: "other",
        suggestedPrice: 10,
        tags: [],
        qualityScore: 5,
        recommendations: ["Manual review needed"],
      },
      { status: 200 },
    );
  }
}
