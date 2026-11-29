// Approvals in several steps (build order step 2: "creative lead, client, legal"). Pure.
//
// No imports from "@/…" here — the node:test suite loads this file directly.

export type StepKind = "team" | "client";
export type StepRole = "admin" | "producer" | "reviewer";

export interface ApprovalStep {
  name: string;
  kind: StepKind;
  /** Team steps: who may decide it (the owner always may). */
  roles: StepRole[];
}

export const DEFAULT_STEPS: ApprovalStep[] = [{ name: "Internal review", kind: "team", roles: ["admin", "reviewer"] }];
export const MAX_STEPS = 5;
const STEP_ROLES: readonly StepRole[] = ["admin", "producer", "reviewer"];

export type StepsResult = { ok: true; steps: ApprovalStep[] } | { ok: false; error: string };

/** An approval chain as entered: 1–5 steps, each named, team (with who decides) or client. */
export function cleanSteps(input: unknown): StepsResult {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: "Add at least one step." };
  if (input.length > MAX_STEPS) return { ok: false, error: `An approval has at most ${MAX_STEPS} steps.` };
  const steps: ApprovalStep[] = [];
  for (const raw of input) {
    const step = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const name = typeof step.name === "string" ? step.name.replace(/\s+/g, " ").trim().slice(0, 60) : "";
    if (!name) return { ok: false, error: "Give every step a name, e.g. Creative lead, Client, Legal." };
    const kind: StepKind = step.kind === "client" ? "client" : "team";
    const roles =
      kind === "team"
        ? Array.from(new Set((Array.isArray(step.roles) ? step.roles : []).filter((r): r is StepRole => STEP_ROLES.includes(r as StepRole))))
        : [];
    if (kind === "team" && roles.length === 0) return { ok: false, error: `Choose who decides "${name}".` };
    steps.push({ name, kind, roles });
  }
  return { ok: true, steps };
}

/** A stored chain, or the default when there's none (or it no longer reads). */
export function stepsFrom(stored: unknown): ApprovalStep[] {
  const cleaned = cleanSteps(stored);
  return cleaned.ok ? cleaned.steps : DEFAULT_STEPS;
}

export type ApprovalStatus = "in_review" | "changes_requested" | "approved" | "cancelled";

/** Who may decide this step: the owner always; on a team step, the roles it names. Client steps are decided on the review link. */
export function canDecide(step: ApprovalStep | undefined, role: string): boolean {
  if (!step || step.kind !== "team") return false;
  return role === "owner" || (step.roles as string[]).includes(role);
}

export interface ApprovalState {
  status: ApprovalStatus;
  current_step: number;
  steps: ApprovalStep[];
}

export type Decision = "approved" | "changes_requested";

/** Where a decision on the current step leaves the approval. */
export function advance(state: ApprovalState, decision: Decision): { status: ApprovalStatus; current_step: number; done: boolean } {
  if (state.status !== "in_review") throw new Error("Only work in review can be decided.");
  if (decision === "changes_requested") return { status: "changes_requested", current_step: state.current_step, done: false };
  const next = state.current_step + 1;
  if (next >= state.steps.length) return { status: "approved", current_step: state.current_step, done: true };
  return { status: "in_review", current_step: next, done: false };
}

/** The library's review status for files in an approval with this status. */
export function reviewStatusFor(status: ApprovalStatus): "in_review" | "changes_requested" | "approved" | "none" {
  return status === "cancelled" ? "none" : status;
}

/**
 * Nobody approves their own submission on a team step (four eyes), except the owner of a workspace, who
 * may be the only person in it.
 */
export function selfApprovalBlocked(submittedBy: string | null, deciderId: string, deciderRole: string): boolean {
  return deciderRole !== "owner" && submittedBy !== null && submittedBy === deciderId;
}

export const STATUS_LABELS: Record<ApprovalStatus, string> = {
  in_review: "In review",
  changes_requested: "Changes requested",
  approved: "Approved",
  cancelled: "Cancelled",
};
