// One finished video per Decision Layer hand-off (Charles 2026-11-26: "multiple videos were generated when it
// was sent over to remix studio. I thought we fixed this"). A clip whose lips were off is remade, then the lip
// sync tool redraws the remake's mouths (AgentChat, LIP_SYNC_AFTER_REMAKE). That made two videos on the canvas:
// the remake with the old lips, then its lip-synced copy. Now the remake is held back while its lips are fixed
// and leaves the list once the fixed copy is there, so the creator sees one video. If the lip sync can't start
// by itself (no credits, a card to press), the remake shows as before. Pure.

import { LIP_SYNC_LABEL } from "./lipSyncRules.ts";

/** A Decision Layer hand-off whose brief has the LIP SYNC section (handOffRequest → lipSyncLine). */
export function syncsAfterRemake(source: unknown, initialInstruction: unknown): boolean {
  return source === "decision_layer" && typeof initialInstruction === "string" && /LIP SYNC: Fix the lip sync/.test(initialInstruction);
}

/** How long the canvas waits for the lip-synced copy before it shows the remake anyway (fal takes ~2–6 minutes). */
export const LIPS_WAIT_MS = 15 * 60_000;

/** This browser's note that the remake's lips are being fixed (so a reload keeps the remake held back). */
export const lipsPendingKey = (projectId: string) => `kaizora_remix_lips_${projectId}`;

type TreeVersion = { id: string; number: number; label: string | null; children: TreeVersion[] };

/** The hand-off's remake: the project's first version. */
function remakeOf<T extends TreeVersion>(nodes: readonly T[]): T | null {
  return nodes.reduce<T | null>((first, n) => (!first || n.number < first.number ? n : first), null);
}

/** True once the remake's lip-synced copy exists. */
export function lipsFixed<T extends TreeVersion>(nodes: readonly T[]): boolean {
  return Boolean(remakeOf(nodes)?.children.some((c) => c.label === LIP_SYNC_LABEL));
}

/**
 * The versions the creator sees in a lip sync hand-off: without the remake while its lips are being fixed,
 * and without it once its lip-synced copy is there (the copy and anything made from the remake take its place).
 */
export function oneFinishedVideo<T extends TreeVersion>(nodes: T[], fixingLips: boolean): T[] {
  const remake = remakeOf(nodes);
  if (!remake || !(fixingLips || lipsFixed(nodes))) return nodes;
  return nodes.flatMap((n) => (n.id === remake.id ? (n.children as T[]) : [n]));
}
