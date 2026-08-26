// Shared blueprint types and pure helpers.
//
// A blueprint is the "how it was made" companion to an asset or a bundle:
// ordered steps, an optional project file, or both. Creators choose whether it
// unlocks with the listing (`included`) or sells on its own (`paid`).
//
// Kept free of server imports so the marketplace grid, the creator editor and
// the API routes can all pull from it.

export type BlueprintAccessMode = "included" | "paid";

export type BlueprintDifficulty = "beginner" | "intermediate" | "advanced";

export type BlueprintStep = {
  id?: string;
  position: number;
  title: string;
  body?: string | null;
  prompt_text?: string | null;
  tool_name?: string | null;
  attachment_path?: string | null;
  attachment_name?: string | null;
  attachment_type?: string | null;
};

export type Blueprint = {
  id: string;
  creator_id: string;
  asset_id: string | null;
  bundle_id: string | null;
  title: string;
  summary: string | null;
  access_mode: BlueprintAccessMode;
  price_cents: number;
  difficulty: BlueprintDifficulty | null;
  estimated_minutes: number | null;
  tools: string[] | null;
  file_path: string | null;
  file_name: string | null;
  file_size: number | null;
  is_published: boolean;
  created_at?: string;
  updated_at?: string;
};

/**
 * What the current viewer is allowed to see. `locked` still returns step
 * titles so the teaser can show what's inside without giving it away.
 */
export type BlueprintAccess = "owner" | "unlocked" | "locked";

export type BlueprintPayload = Blueprint & {
  access: BlueprintAccess;
  step_count: number;
  steps: BlueprintStep[];
};

export const BLUEPRINT_DIFFICULTIES: {
  value: BlueprintDifficulty;
  label: string;
}[] = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
];

/** Storage prefix inside the existing `assets` bucket. */
export function blueprintStoragePrefix(userId: string) {
  return `${userId}/blueprints`;
}

export function blueprintStorageUrl(path?: string | null) {
  if (!path) return null;
  if (path.startsWith("http")) return path;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/assets/${path}`;
}

/**
 * Publishing an empty blueprint is the one way a card can promise something
 * that isn't there, so both the editor and the API check this.
 */
export function hasBlueprintContent(input: {
  steps?: Pick<BlueprintStep, "title">[] | null;
  file_path?: string | null;
}) {
  const namedSteps = (input.steps ?? []).filter((step) => step.title?.trim());
  return namedSteps.length > 0 || !!input.file_path;
}

export function blueprintPriceLabel(blueprint: {
  access_mode: BlueprintAccessMode;
  price_cents: number;
}) {
  if (blueprint.access_mode === "included") return "Included";
  return `$${(blueprint.price_cents / 100).toFixed(2)}`;
}

/** "Blueprint" on the card for an included one, "Blueprint $12" for a paid one. */
export function blueprintBadgeLabel(blueprint: {
  access_mode: BlueprintAccessMode;
  price_cents: number;
}) {
  return blueprint.access_mode === "included"
    ? "Blueprint"
    : `Blueprint ${blueprintPriceLabel(blueprint)}`;
}

export function blueprintDurationLabel(minutes?: number | null) {
  if (!minutes || minutes <= 0) return null;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/**
 * Normalizes a step list coming off the editor: drops untitled rows and
 * renumbers so `position` always reflects the order the creator sees.
 */
export function normalizeBlueprintSteps(steps: BlueprintStep[]): BlueprintStep[] {
  return steps
    .filter((step) => step.title?.trim())
    .map((step, index) => ({
      ...step,
      position: index,
      title: step.title.trim(),
      body: step.body?.trim() || null,
      prompt_text: step.prompt_text?.trim() || null,
      tool_name: step.tool_name?.trim() || null,
    }));
}

// ── Editor draft ───────────────────────────────────────────────────────────
// The creator form keeps price and duration as strings because they're typed
// into text inputs; `blueprintDraftToPayload` is the one place that converts.

export type BlueprintDraft = {
  id?: string;
  title: string;
  summary: string;
  access_mode: BlueprintAccessMode;
  price_dollars: string;
  difficulty: BlueprintDifficulty | "";
  estimated_minutes: string;
  tools: string[];
  file_path: string | null;
  file_name: string | null;
  file_size: number | null;
  is_published: boolean;
  steps: BlueprintStep[];
};

export function emptyBlueprintDraft(): BlueprintDraft {
  return {
    title: "",
    summary: "",
    access_mode: "included",
    price_dollars: "",
    difficulty: "",
    estimated_minutes: "",
    tools: [],
    file_path: null,
    file_name: null,
    file_size: null,
    is_published: true,
    steps: [],
  };
}

export function emptyBlueprintStep(position: number): BlueprintStep {
  return {
    position,
    title: "",
    body: "",
    prompt_text: "",
    tool_name: "",
    attachment_path: null,
    attachment_name: null,
    attachment_type: null,
  };
}

export function blueprintToDraft(blueprint: BlueprintPayload): BlueprintDraft {
  return {
    id: blueprint.id,
    title: blueprint.title,
    summary: blueprint.summary ?? "",
    access_mode: blueprint.access_mode,
    price_dollars:
      blueprint.access_mode === "paid" && blueprint.price_cents
        ? (blueprint.price_cents / 100).toFixed(2)
        : "",
    difficulty: blueprint.difficulty ?? "",
    estimated_minutes: blueprint.estimated_minutes
      ? String(blueprint.estimated_minutes)
      : "",
    tools: blueprint.tools ?? [],
    file_path: blueprint.file_path,
    file_name: blueprint.file_name,
    file_size: blueprint.file_size,
    is_published: blueprint.is_published,
    steps: blueprint.steps ?? [],
  };
}

export function blueprintDraftToPayload(draft: BlueprintDraft) {
  const paid = draft.access_mode === "paid";
  const priceCents = paid
    ? Math.round((parseFloat(draft.price_dollars) || 0) * 100)
    : 0;

  return {
    title: draft.title.trim(),
    summary: draft.summary.trim() || null,
    access_mode: draft.access_mode,
    price_cents: priceCents,
    difficulty: draft.difficulty || null,
    estimated_minutes: draft.estimated_minutes
      ? Number(draft.estimated_minutes)
      : null,
    tools: draft.tools,
    file_path: draft.file_path,
    file_name: draft.file_name,
    file_size: draft.file_size,
    is_published: draft.is_published,
    steps: normalizeBlueprintSteps(draft.steps),
  };
}

/**
 * Submit-time validation shared by every surface that saves a blueprint, so
 * the form and the API agree on what counts as a complete one.
 */
export function validateBlueprintDraft(draft: BlueprintDraft): string | null {
  if (!draft.title.trim()) return "Give the blueprint a title";

  if (!hasBlueprintContent({ steps: draft.steps, file_path: draft.file_path })) {
    return "Add at least one step or attach a file";
  }

  if (draft.access_mode === "paid") {
    const price = parseFloat(draft.price_dollars);
    if (!price || price <= 0) return "Set a price for the blueprint";
  }

  return null;
}

// ── Marketplace filter ─────────────────────────────────────────────────────

export type BlueprintFilter = "all" | "any" | "included" | "paid";

export const BLUEPRINT_FILTER_OPTIONS: {
  value: BlueprintFilter;
  label: string;
}[] = [
  { value: "all", label: "Any Listing" },
  { value: "any", label: "With Blueprint" },
  { value: "included", label: "Blueprint Included" },
  { value: "paid", label: "Blueprint Sold Separately" },
];

/**
 * One predicate for both halves of the marketplace grid — assets read their
 * blueprint from a client-side map and bundles from the API payload, so
 * without this they drift apart the moment a mode is added.
 */
export function matchesBlueprintFilter(
  blueprint: { access_mode: BlueprintAccessMode } | null | undefined,
  filter: BlueprintFilter,
) {
  if (filter === "all") return true;
  if (!blueprint) return false;
  if (filter === "any") return true;
  return blueprint.access_mode === filter;
}
