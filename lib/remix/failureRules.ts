// Turns a generation failure into a message that names the reference at
// fault, so the creator knows what to replace. Pure — no server imports.

export type FailureReference = { id: string; role: string; position: number; media: string };

const MAX_DETAIL_CHARS = 160;
const URL_FIELDS: Record<string, string> = { image_urls: "image", video_urls: "video", audio_urls: "audio" };

/** How the studio shows a reference: "Video 2 (motion)" (position is 0-based). */
export function referenceName(ref: FailureReference): string {
  const kind = ref.media === "video" ? "Video" : ref.media === "audio" ? "Audio" : "Image";
  return `${kind} ${ref.position + 1} (${ref.role})`;
}

type FieldError = { loc?: unknown; msg?: unknown };

function fieldErrors(error: unknown): FieldError[] {
  const body = (error as { body?: { detail?: unknown } } | null)?.body;
  return Array.isArray(body?.detail) ? (body.detail as FieldError[]) : [];
}

const clean = (text: string) =>
  text.replace(/https?:\/\/\S+/g, "[file]").replace(/\s+/g, " ").trim().slice(0, MAX_DETAIL_CHARS);

/**
 * The provider's validation errors mapped to our references. fal reports
 * e.g. loc ["body", "video_urls", 0]: the first video sent, which is the
 * first video reference by position (the order URLs are sent in).
 */
export function describeRejection(
  error: unknown,
  references: FailureReference[],
  modelName: string,
): { message: string; referenceIds: string[] } {
  const sorted = [...references].sort((a, b) => a.position - b.position);
  const blamed: FailureReference[] = [];
  const details: string[] = [];

  for (const e of fieldErrors(error)) {
    const loc = Array.isArray(e.loc) ? e.loc : [];
    const field = loc.find((part) => typeof part === "string" && part in URL_FIELDS) as string | undefined;
    const index = loc.find((part) => typeof part === "number") as number | undefined;
    const msg = typeof e.msg === "string" ? clean(e.msg) : "";
    if (!field) {
      if (msg) details.push(msg);
      continue;
    }
    const ofKind = sorted.filter((r) => r.media === URL_FIELDS[field]);
    const hit = index !== undefined ? ofKind[index] : ofKind.length === 1 ? ofKind[0] : undefined;
    if (hit && !blamed.includes(hit)) {
      blamed.push(hit);
      details.push(msg ? `${referenceName(hit)}: ${msg}` : referenceName(hit));
    } else if (msg) {
      details.push(msg);
    }
  }

  if (blamed.length) {
    return {
      message: `The ${modelName} couldn't use ${blamed.map(referenceName).join(", ")}. ${details.join(" ")} Replace or remove it, then try again.`
        .replace(/\s+/g, " ")
        .trim(),
      referenceIds: blamed.map((r) => r.id),
    };
  }

  const fallback = details[0] ?? (error instanceof Error ? clean(error.message) : "");
  return {
    message: `The ${modelName} rejected this request${fallback ? `: ${fallback}` : ""}.`,
    referenceIds: [],
  };
}

/** A reference whose file is gone: retrying cannot help, so name it once. */
export function missingReferenceMessage(ref: FailureReference): string {
  return `${referenceName(ref)} is no longer available. Remove it and add it again, then try again.`;
}
