// How far a "Join clips" render is, for the page that waits for it (Charles 2026-11-30: "There's no
// indication that work is happening other than the message"). The words and the percentages are pure;
// the live numbers sit in this server process, and the finished video (or the failure notice) in the
// database says how it ended, so a restart never leaves a wrong answer.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export type JoinStage = "opening" | "joining" | "saving";
export type JoinStep = { stage: JoinStage; done: number; total: number };

/** A render can take this long (the ffmpeg limit plus opening and saving); after it, it isn't coming. */
export const JOIN_GIVE_UP_MS = 15 * 60_000;

/** Opening the clips is the first fifth, joining them most of the bar, saving the last of it. Never 100 before it's done. */
export function joinPercent({ stage, done, total }: JoinStep): number {
  const part = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  if (stage === "opening") return Math.round(part * 20);
  if (stage === "joining") return Math.round(20 + part * 72);
  return 95;
}

/** What is happening now, in words. */
export function joinLabel(step: JoinStep | null): string {
  if (!step) return "Joining your clips";
  if (step.stage === "opening") return `Opening clip ${Math.min(step.total, step.done + 1)} of ${step.total}`;
  if (step.stage === "joining") return "Joining them into one video";
  return "Saving your video";
}

/** Seconds of video written so far, from a piece of ffmpeg's -progress output; null when it has none. */
export function secondsWritten(chunk: string): number | null {
  const found = [...chunk.matchAll(/^out_time_us=(\d+)/gm)].pop();
  return found ? Number(found[1]) / 1_000_000 : null;
}

const store = globalThis as typeof globalThis & { __kaizoraJoins?: Map<string, JoinStep> };
const steps = (store.__kaizoraJoins ??= new Map<string, JoinStep>());

export const joinStep = (id: string): JoinStep | null => steps.get(id) ?? null;
export function setJoinStep(id: string, step: JoinStep | null): void {
  if (step) steps.set(id, step);
  else steps.delete(id);
}
