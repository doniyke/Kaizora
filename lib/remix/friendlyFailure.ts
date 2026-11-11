// What a creator reads when a generation fails: short and plain, never the
// model's own error text (that stays in the job record and logs). Pure.

export function friendlyFailure(detail: string | null | undefined): string {
  const d = (detail ?? "").toLowerCase();
  if (/likeness|real people|private information|celebrit/.test(d)) return "That person couldn't be used here. Try another photo.";
  if (/safety|policy|not allowed|inappropriate|nsfw|refus|reject/.test(d)) return "That request couldn't be made. Try changing it a little.";
  if (/too large|too long|too short|format|resolution|dimension/.test(d)) return "One of your files couldn't be used. Try a shorter or smaller one.";
  if (/credit|balance/.test(d)) return "Not enough credits.";
  return "That one didn't work.";
}
