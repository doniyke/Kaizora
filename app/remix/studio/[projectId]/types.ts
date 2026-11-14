import type { BlueprintInput, Conflict } from "@/lib/remix/blueprintRules";
import type { ImageDna } from "@/lib/remix/dnaSchema";
import type { RemixEstimate } from "@/lib/remix/billingRules";
import type { CheckSummary } from "@/lib/remix/versionRules";

export type Project = {
  id: string;
  title: string;
  source: "library" | "decision_layer" | "upload";
  initial_instruction: string | null;
  initial_plan: string | null;
  /** Decision Layer's suggested listing price (USD), kept from the hand-off. Never a credit charge. */
  decision_layer_pricing?: { suggested_price: number | null; honest_low: number | null } | null;
};

export type Reference = {
  id: string;
  role: string;
  position: number;
  media_type: string;
  duration_seconds?: number | null;
  voice_consent?: string | null;
  ownership: "owned" | "licensed" | "external";
  /** Where the file lives (tells uploads, Decision Layer files and agency library files apart). */
  storage_bucket?: string;
  /** The vault asset this came from, when it did. */
  source_asset_id?: string | null;
  dna: ImageDna | null;
  dna_status: "pending" | "analyzing" | "ready" | "failed";
  dna_error: string | null;
  preview_url: string | null;
  created_at?: string;
};

export type StoredBlueprint = {
  id: string;
  blueprint: {
    conflicts: Conflict[];
    limitations: string[];
    /** Every reference with its role; "primary" leads its role (absent on older plans). */
    sources?: Array<{ referenceId: string; role: string; position: number; media: string; priority?: "primary" | "supporting" }>;
    validationPlan: Record<string, string>;
    output: { aspectRatio: string; resolution: string };
  };
  estimated_credits: number;
};

export type Job = {
  id: string;
  status: "queued" | "running" | "checking" | "correcting" | "done" | "failed" | "cancelled";
  status_detail: string | null;
  charged_credits: number;
  reserved_credits: number;
  auto_retries_used: number;
  error: string | null;
  /** When the job was queued (for the time-so-far on the waiting screen). */
  created_at?: string;
};

export type VersionNode = {
  id: string;
  number: number;
  label: string | null;
  parent_version_id: string | null;
  created_at: string;
  preview_url: string | null;
  media_type?: string;
  checks: CheckSummary;
  /** Overall AI rating 0–100, or null when nothing was rated. */
  fidelity?: number | null;
  children: VersionNode[];
};

export type VersionDetail = {
  version: {
    id: string;
    label: string | null;
    preview_url: string | null;
    saved_asset_id: string | null;
    media_type?: string;
    validation: Record<string, { method?: string; verdict?: string; reason?: string; faceMatch?: string; score?: number; threshold?: number }>;
    checks: CheckSummary;
  };
  references: Array<{ id: string; role: string; position: number; media_type?: string; preview_url: string | null }>;
  refineInput: BlueprintInput | null;
  limitations: string[];
  /** A backup model or method made this result (never silent): a plain note, or null. */
  /** pictureIds: the references the model was given as its pictures; model: its name (superadmins only). */
  generation?: { fallbackFrom: string[]; note: string | null; pictureIds?: string[]; model?: string };
};

export type { BlueprintInput, Conflict, RemixEstimate };

export const TERMINAL_JOB_STATUSES = new Set(["done", "failed", "cancelled"]);
