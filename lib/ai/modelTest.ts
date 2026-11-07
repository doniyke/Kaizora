// A real call to a model before it's saved, shaped like the app's own calls:
// an image and audio inline, the same settings, a JSON reply. It goes through
// the same client and API the app uses, so it answers the questions that
// decide whether a model can run here: does this account and region have it,
// and does it work through this API?

import { disableGeminiFallback, THINKING_MODEL_MAX_OUTPUT_TOKENS } from "@/lib/ai/gemini";
import { getGoogleAiClient } from "@/lib/ai/googleClient";
import { logGeminiUsage } from "@/lib/ai/geminiUsage";

const TEST_TIMEOUT_MS = 90_000;

// A 1×1 PNG.
const TEST_IMAGE =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** A quarter of a second of silence, as a WAV file. */
function testAudio(): string {
  const samples = 2000;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(8000, 24); // samples per second
  header.writeUInt32LE(8000, 28); // bytes per second
  header.writeUInt16LE(1, 32); // bytes per sample
  header.writeUInt16LE(8, 34); // bits per sample
  header.write("data", 36);
  header.writeUInt32LE(samples, 40);
  return Buffer.concat([header, Buffer.alloc(samples, 128)]).toString("base64");
}

export type ModelTestResult = { ok: true; ms: number } | { ok: false; error: string };

export async function testModel(model: string, userId: string): Promise<ModelTestResult> {
  const startedAt = Date.now();
  try {
    const client = getGoogleAiClient().getGenerativeModel({ model }, { timeout: TEST_TIMEOUT_MS });
    const result = await client.generateContent(
      {
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: "image/png", data: TEST_IMAGE } },
              { inlineData: { mimeType: "audio/wav", data: testAudio() } },
              { text: 'This is a connection test with a blank image and silent audio. Reply with only this JSON: {"ok": true}' },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
          maxOutputTokens: THINKING_MODEL_MAX_OUTPUT_TOKENS,
        },
      },
      // A fallback model answering would pass a test this model failed.
      disableGeminiFallback(),
    );
    void logGeminiUsage(result, { feature: "admin_model_test", model, userId });

    const reply = result.response.text().trim();
    if (!reply) return { ok: false, error: "The model returned an empty reply." };
    try {
      JSON.parse(reply);
    } catch {
      return { ok: false, error: `The model didn't return JSON: ${reply.slice(0, 200)}` };
    }
    return { ok: true, ms: Date.now() - startedAt };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message.slice(0, 600) : String(error) };
  }
}
