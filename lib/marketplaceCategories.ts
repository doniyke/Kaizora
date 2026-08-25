// KAIZORA marketplace taxonomy — the single source of truth for asset
// categories and subcategories.
//
// Consumed by the upload form (app/creator/assets/create), the asset edit form
// (app/creator/assets/[id]), the marketplace upload + category filter
// (app/marketplace) and the AI analysis prompts (app/api/ai/analyze-asset).
// Keep it free of React / framework imports so server routes can pull it in.
//
// `value` is what lands in the `assets.category` / `assets.subcategory` text
// columns, so slugs are permanent — relabel freely, but never rename a slug
// without migrating the rows that already carry it.

export type MarketplaceSubcategory = {
  value: string;
  label: string;
  /** Shown to the analysis model so it can pick the right slug. */
  description?: string;
};

export type MarketplaceCategory = {
  value: string;
  label: string;
  description?: string;
  /**
   * Content type the upload form switches to when this category is picked.
   * Left unset where a category spans several content types, so picking it
   * doesn't overwrite a content type the creator already chose.
   */
  contentType?: string;
  /**
   * Content types this category is a candidate for during AI analysis. Drives
   * `taxonomyForPrompt`, which scopes each prompt to the relevant categories.
   */
  appliesTo: string[];
  subcategories: MarketplaceSubcategory[];
};

export const MARKETPLACE_CATEGORIES: MarketplaceCategory[] = [
  // ── Demand-ranked commercial categories ───────────────────────────────────
  // Ordered by buyer demand, so the highest-demand categories surface first in
  // the picker and the marketplace filter.
  {
    value: "ai-ugc-ads",
    label: "AI UGC Ads",
    description:
      "AI-generated user-generated-content style ads — creator-style testimonial, unboxing and demo ads made for brands",
    contentType: "video",
    appliesTo: ["video"],
    subcategories: [],
  },
  {
    value: "short-form-video-ads",
    label: "Short Form Video Ads",
    description:
      "Short-form paid ad creative cut for TikTok, Reels and Shorts placements",
    contentType: "video",
    appliesTo: ["video"],
    subcategories: [],
  },
  {
    value: "ecommerce-product-content",
    label: "Ecommerce Product Content",
    description:
      "Product photography, listing imagery and demo video made for online storefronts and product pages",
    appliesTo: ["image", "video"],
    subcategories: [],
  },
  {
    value: "ai-spokesperson",
    label: "AI Spokesperson",
    description:
      "AI avatar or presenter delivering scripted brand messaging to camera",
    contentType: "video",
    appliesTo: ["video"],
    subcategories: [],
  },
  {
    value: "product-lifestyle-video",
    label: "Product/Lifestyle Video",
    description:
      "Products shown in real-world lifestyle context rather than on a plain background",
    contentType: "video",
    appliesTo: ["video"],
    subcategories: [],
  },
  {
    value: "social-media-creative",
    label: "Social Media Creative",
    description:
      "Organic social content — posts, banners, thumbnails and story creative",
    appliesTo: ["image", "video"],
    subcategories: [],
  },
  {
    value: "ai-product-images",
    label: "AI Product Images",
    description:
      "AI-generated product shots, packshots and mockups on clean or styled backgrounds",
    contentType: "image",
    appliesTo: ["image"],
    subcategories: [],
  },
  {
    value: "ai-animation",
    label: "AI Animation",
    description:
      "AI-generated animation, animated characters and motion sequences",
    contentType: "video",
    appliesTo: ["video"],
    subcategories: [],
  },
  {
    value: "ai-voice",
    label: "AI Voice",
    description: "AI voiceover, narration and synthetic speech",
    contentType: "audio",
    appliesTo: ["audio"],
    subcategories: [],
  },
  {
    value: "ai-music",
    label: "AI Music",
    description: "AI-generated music tracks, beds and jingles",
    contentType: "audio",
    appliesTo: ["audio"],
    subcategories: [],
  },
  {
    value: "3d-vfx",
    label: "3D/VFX",
    description: "3D renders, models and visual-effects elements",
    appliesTo: ["image", "video"],
    subcategories: [],
  },
  {
    value: "prompts",
    label: "Prompts",
    description: "Reusable prompt packs and prompt-engineering templates",
    contentType: "text",
    appliesTo: ["text"],
    subcategories: [],
  },

  // ── General media categories ──────────────────────────────────────────────
  // Broad buckets that predate the demand-ranked list. Their subcategories
  // stay the fine-grained taxonomy.
  {
    value: "visual",
    label: "Visual",
    contentType: "image",
    appliesTo: ["image"],
    subcategories: [
      {
        value: "ai-images",
        label: "AI Images",
        description: "General AI-generated images",
      },
      {
        value: "ai-illustrations",
        label: "AI Illustrations",
        description: "Digital illustrations, artwork",
      },
      {
        value: "concept-art",
        label: "Concept Art",
        description: "Concept art for games, films, projects",
      },
      {
        value: "character-designs",
        label: "Character Designs",
        description: "Character sheets, designs",
      },
      {
        value: "environments-worlds",
        label: "Environments & Worlds",
        description: "Landscapes, environments, world-building",
      },
      {
        value: "backgrounds-textures",
        label: "Backgrounds & Textures",
        description: "Background images, seamless textures",
      },
      {
        value: "icons-ui-assets",
        label: "Icons & UI Assets",
        description: "Icons, UI elements, interface assets",
      },
      {
        value: "logos-brand-elements",
        label: "Logos & Brand Elements",
        description: "Logos, brand marks, identity elements",
      },
      {
        value: "posters-cover-art",
        label: "Posters & Cover Art",
        description: "Posters, album covers, book covers",
      },
      {
        value: "social-media-visuals",
        label: "Social Media Visuals",
        description: "Social media posts, banners, thumbnails",
      },
      {
        value: "print-ready-assets",
        label: "Print-Ready Assets",
        description: "Print-quality assets, merchandise designs",
      },
      {
        value: "stock-style-imagery",
        label: "Stock-Style Imagery",
        description: "Stock photo style images",
      },
      {
        value: "generative-art-collections",
        label: "Generative Art Collections",
        description: "Abstract generative art, patterns",
      },
    ],
  },
  {
    value: "video",
    label: "Video",
    contentType: "video",
    appliesTo: ["video"],
    subcategories: [
      {
        value: "ai-video-clips",
        label: "AI Video Clips",
        description: "General AI-generated video clips",
      },
      {
        value: "cinematic-sequences",
        label: "Cinematic Sequences",
        description: "Cinematic footage, film-style sequences",
      },
      {
        value: "motion-graphics",
        label: "Motion Graphics",
        description: "Animated graphics, kinetic typography",
      },
      {
        value: "transitions",
        label: "Transitions",
        description: "Video transitions, wipes, effects",
      },
      {
        value: "overlays",
        label: "Overlays",
        description: "Video overlays, light leaks, bokeh",
      },
      {
        value: "animated-backgrounds",
        label: "Animated Backgrounds",
        description: "Looping animated backgrounds",
      },
      {
        value: "short-form-video-assets",
        label: "Short-Form Video Assets",
        description: "TikTok/Reels/Shorts ready content",
      },
      {
        value: "video-templates",
        label: "Video Templates",
        description: "Editable video templates",
      },
      {
        value: "reels-shorts-assets",
        label: "Reels & Shorts Assets",
        description: "Social media short-form assets",
      },
      {
        value: "b-roll-footage",
        label: "B-Roll Footage",
        description: "Supplementary B-roll footage",
      },
      {
        value: "visual-effects-vfx",
        label: "Visual Effects (VFX)",
        description: "VFX elements, explosions, particles",
      },
      {
        value: "ai-generated-animations",
        label: "AI-Generated Animations",
        description: "AI-created animations",
      },
    ],
  },
  {
    value: "audio",
    label: "Audio",
    contentType: "audio",
    appliesTo: ["audio"],
    subcategories: [
      {
        value: "ai-music-tracks",
        label: "AI Music Tracks",
        description: "Full AI-generated music tracks",
      },
      {
        value: "beats-instrumentals",
        label: "Beats & Instrumentals",
        description: "Beats, instrumentals, backing tracks",
      },
      {
        value: "sound-effects-sfx",
        label: "Sound Effects (SFX)",
        description: "Sound effects for games, videos, apps",
      },
      {
        value: "ambience-atmospheres",
        label: "Ambience & Atmospheres",
        description: "Ambient sounds, atmosphere loops",
      },
      {
        value: "vocal-samples",
        label: "Vocal Samples",
        description: "Vocal samples, choir, voice snippets",
      },
      {
        value: "ai-voice-clips",
        label: "AI Voice Clips",
        description: "AI-generated voice clips",
      },
      {
        value: "narration-audio",
        label: "Narration Audio",
        description: "Narration, voiceover audio",
      },
      {
        value: "dialogue-packs",
        label: "Dialogue Packs",
        description: "Dialogue recordings, conversation packs",
      },
      {
        value: "audio-loops",
        label: "Audio Loops",
        description: "Loopable audio segments",
      },
      {
        value: "podcast-assets",
        label: "Podcast Assets",
        description: "Podcast intros, outros, transitions",
      },
    ],
  },
  {
    // Recovered from the analyze-asset prompts, which have always tagged PDFs
    // and documents `category: "text"` even though no dropdown offered it.
    value: "text",
    label: "Text & Documents",
    contentType: "text",
    appliesTo: ["text"],
    subcategories: [
      {
        value: "templates",
        label: "Templates",
        description: "Document templates, business templates",
      },
      {
        value: "guides-tutorials",
        label: "Guides & Tutorials",
        description: "How-to guides, tutorials, educational content",
      },
      { value: "ebooks", label: "E-Books", description: "E-books, digital books" },
      {
        value: "worksheets",
        label: "Worksheets",
        description: "Worksheets, workbooks, planners",
      },
      {
        value: "business-docs",
        label: "Business Docs",
        description: "Business plans, proposals, reports",
      },
      {
        value: "creative-writing",
        label: "Creative Writing",
        description: "Stories, scripts, creative pieces",
      },
      {
        value: "research-papers",
        label: "Research Papers",
        description: "Research, whitepapers, academic content",
      },
      {
        value: "checklists",
        label: "Checklists",
        description: "Checklists, cheat sheets, reference cards",
      },
      {
        // Same slug as the Visual subcategory, deliberately: PDF rows the AI
        // route already tagged carry it, and lookups are scoped by category.
        value: "print-ready-assets",
        label: "Print-Ready Documents",
        description: "Print-ready designs, brochures, flyers",
      },
    ],
  },
];

/** Legacy keyed shape, for call sites that index by category slug. */
export const MARKETPLACE_CATEGORY_MAP: Record<string, MarketplaceCategory> =
  Object.fromEntries(MARKETPLACE_CATEGORIES.map((c) => [c.value, c]));

export function getCategory(value: string): MarketplaceCategory | undefined {
  return MARKETPLACE_CATEGORY_MAP[value];
}

export function getSubcategories(
  categoryValue: string,
): MarketplaceSubcategory[] {
  return getCategory(categoryValue)?.subcategories ?? [];
}

/**
 * Display label for a stored category slug. Falls back to the raw value so
 * assets carrying a retired slug still render something meaningful.
 */
export function categoryLabel(value?: string | null): string {
  if (!value) return "";
  return getCategory(value)?.label ?? value;
}

export function subcategoryLabel(
  categoryValue?: string | null,
  subcategoryValue?: string | null,
): string {
  if (!subcategoryValue) return "";
  if (categoryValue) {
    const hit = getSubcategories(categoryValue).find(
      (s) => s.value === subcategoryValue,
    );
    if (hit) return hit.label;
  }
  // Category unknown or mismatched — search the whole taxonomy.
  for (const category of MARKETPLACE_CATEGORIES) {
    const hit = category.subcategories.find((s) => s.value === subcategoryValue);
    if (hit) return hit.label;
  }
  return subcategoryValue;
}

export function contentTypeForCategory(
  categoryValue: string,
): string | undefined {
  return getCategory(categoryValue)?.contentType;
}

/** A flat, searchable row covering every category and subcategory. */
export type CategorySearchEntry = {
  /** "category" rows select a whole category; "subcategory" rows narrow it. */
  kind: "category" | "subcategory";
  category: string;
  categoryLabel: string;
  subcategory?: string;
  label: string;
  /** True on a category row that has subcategories beneath it. */
  hasChildren: boolean;
  /** Pre-lowercased haystack: own label + parent label + slug. */
  haystack: string;
};

export const CATEGORY_SEARCH_INDEX: CategorySearchEntry[] =
  MARKETPLACE_CATEGORIES.flatMap((category) => [
    {
      kind: "category" as const,
      category: category.value,
      categoryLabel: category.label,
      label: category.label,
      hasChildren: category.subcategories.length > 0,
      haystack: `${category.label} ${category.value}`.toLowerCase(),
    },
    ...category.subcategories.map((sub) => ({
      kind: "subcategory" as const,
      category: category.value,
      categoryLabel: category.label,
      subcategory: sub.value,
      label: sub.label,
      hasChildren: false,
      haystack: `${sub.label} ${sub.value} ${category.label}`.toLowerCase(),
    })),
  ]);

/**
 * Type-to-search over the taxonomy. An empty query returns the full index so
 * the picker can render the whole tree before anyone types.
 */
export function searchCategories(query: string): CategorySearchEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return CATEGORY_SEARCH_INDEX;
  const matches = CATEGORY_SEARCH_INDEX.filter((entry) =>
    entry.haystack.includes(q),
  );
  // A parent whose own label doesn't match still needs to appear above any
  // matching children, otherwise those children render without their heading.
  const shown = new Set(
    matches.map((m) => `${m.category}:${m.subcategory ?? ""}`),
  );
  const withParents: CategorySearchEntry[] = [];
  for (const entry of CATEGORY_SEARCH_INDEX) {
    const key = `${entry.category}:${entry.subcategory ?? ""}`;
    if (shown.has(key)) {
      withParents.push(entry);
    } else if (
      entry.kind === "category" &&
      entry.hasChildren &&
      matches.some((m) => m.category === entry.category)
    ) {
      withParents.push(entry);
    }
  }
  return withParents;
}

/**
 * Prompt-ready rendering of the taxonomy for the AI analysis routes, so model
 * suggestions can only name slugs the UI actually offers. Scoped by content
 * type — pass "image", "video", "audio" or "text".
 */
export function taxonomyForPrompt(contentType?: string): string {
  const scoped = contentType
    ? MARKETPLACE_CATEGORIES.filter((c) => c.appliesTo.includes(contentType))
    : MARKETPLACE_CATEGORIES;

  return scoped
    .map((category) => {
      const head = `- ${category.value} (${category.label})${
        category.description ? `: ${category.description}` : ""
      }`;
      if (category.subcategories.length === 0) {
        return `${head}\n    subcategory: "" (this category has no subcategories)`;
      }
      const subs = category.subcategories
        .map(
          (s) =>
            `    - ${s.value}${s.description ? `: ${s.description}` : ""}`,
        )
        .join("\n");
      return `${head}\n${subs}`;
    })
    .join("\n");
}
