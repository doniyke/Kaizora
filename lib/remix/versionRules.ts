// Version history helpers: the branch tree, check summaries, and turning a
// stored blueprint back into editable Keep / Change / Add input so "Make
// changes" starts from everything the creator chose before. Pure.

import type { Blueprint, BlueprintInput, KeepElement } from "./blueprintRules.ts";
import { isAdFormat } from "./adFormatRules.ts";

export type VersionRow = {
  id: string;
  parent_version_id: string | null;
  created_at: string;
};

export type VersionNode<T extends VersionRow> = T & {
  /** v1, v2… in creation order across the whole project. */
  number: number;
  children: VersionNode<T>[];
};

/** Versions as a forest (oldest first). Orphans (parent deleted) become roots. */
export function buildVersionTree<T extends VersionRow>(rows: T[]): VersionNode<T>[] {
  const sorted = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const nodes = new Map<string, VersionNode<T>>();
  sorted.forEach((row, i) => nodes.set(row.id, { ...row, number: i + 1, children: [] }));

  const roots: VersionNode<T>[] = [];
  for (const row of sorted) {
    const node = nodes.get(row.id)!;
    const parent = row.parent_version_id ? nodes.get(row.parent_version_id) : undefined;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

export type CheckSummary = { pass: number; weak: number; notEvaluated: number; weakElements: string[] };

/** Counts for the version badge, e.g. "3 pass · 1 weak". */
export function summarizeChecks(results: Record<string, { verdict?: string }> | null | undefined): CheckSummary {
  const summary: CheckSummary = { pass: 0, weak: 0, notEvaluated: 0, weakElements: [] };
  for (const [element, r] of Object.entries(results || {})) {
    if (r?.verdict === "pass") summary.pass += 1;
    else if (r?.verdict === "weak") {
      summary.weak += 1;
      summary.weakElements.push(element);
    } else summary.notEvaluated += 1;
  }
  return summary;
}

/** The output a creator can send again: only what they choose (the frame rate is set by the model, and the plan check refuses it). */
function refineOutput(output: Blueprint["output"]): BlueprintInput["output"] {
  if (output.type !== "video") return { ...output };
  const { fps: _fps, ...chosen } = output;
  return chosen;
}

/**
 * The Keep / Change / Add input that produced a blueprint, so a refinement
 * starts from the same choices. Round-trips with buildBlueprint.
 */
export function blueprintToInput(blueprint: Blueprint): BlueprintInput {
  return {
    keep: Object.keys(blueprint.preserve || {}) as KeepElement[],
    change: { ...(blueprint.modify || {}) },
    add: [...(blueprint.create || [])],
    texts: [...(blueprint.texts || [])],
    instruction: blueprint.instruction || "",
    fidelity: blueprint.fidelity,
    threshold: blueprint.threshold ?? 80,
    output: refineOutput(blueprint.output),
    ...(blueprint.preset ? { preset: blueprint.preset } : {}),
    // A new version of a UGC ad stays a UGC ad.
    ...(isAdFormat(blueprint.adFormat) ? { adFormat: blueprint.adFormat } : {}),
    // A new take of a continued clip still starts where the clip before it ends.
    ...(blueprint.continueFrom ? { continueFromVersionId: blueprint.continueFrom.versionId } : {}),
  };
}

export function cleanVersionLabel(label: unknown): string | null | undefined {
  if (label === null) return null;
  if (typeof label !== "string") return undefined;
  const trimmed = label.trim();
  return trimmed ? trimmed.slice(0, 80) : null;
}
