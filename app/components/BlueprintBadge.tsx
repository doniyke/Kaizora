"use client";

import { DraftingCompass } from "lucide-react";
import {
  blueprintBadgeLabel,
  type BlueprintAccessMode,
} from "@/lib/blueprints";

/**
 * The "comes with a blueprint" marker on marketplace cards.
 *
 * Two tones on purpose: an included blueprint is a reason to pick this listing
 * over another, so it reads as a perk; a paid one is a second thing to buy, so
 * it leads with its price and stays neutral.
 */
export default function BlueprintBadge({
  blueprint,
  size = "sm",
  className = "",
}: {
  blueprint: { access_mode: BlueprintAccessMode; price_cents: number };
  size?: "sm" | "md";
  className?: string;
}) {
  const included = blueprint.access_mode === "included";

  const sizing =
    size === "md"
      ? "px-2.5 py-1 text-[11px] gap-1.5"
      : "px-2 py-0.5 text-[10px] gap-1";

  const tone = included
    ? "bg-amber-500/20 border-amber-400/30 text-amber-200"
    : "bg-black/70 border-white/[0.14] text-gray-200";

  return (
    <span
      title={
        included
          ? "Includes a step-by-step blueprint of how this was made"
          : "A step-by-step blueprint of how this was made is available"
      }
      className={`inline-flex items-center rounded-md backdrop-blur-sm border font-medium whitespace-nowrap ${sizing} ${tone} ${className}`}
    >
      <DraftingCompass
        className={size === "md" ? "w-3.5 h-3.5" : "w-2.5 h-2.5"}
        strokeWidth={2.2}
      />
      {blueprintBadgeLabel(blueprint)}
    </span>
  );
}
