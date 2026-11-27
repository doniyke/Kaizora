"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { resolveAssetMedia } from "@/lib/assetMedia";

export type PublicWork = {
  id: string;
  title: string;
  /** "video" | "image" | "audio" | … as listed. */
  type: string;
  media: ReturnType<typeof resolveAssetMedia>;
  price: string;
  creator: string;
  /** Times the listing was opened or its video played on the landing page (viewCountRules.ts). */
  views: number;
};

type Row = {
  id: string;
  title: string | null;
  content_type: string | null;
  storage_path: string | null;
  thumbnail_path: string | null;
  price_cents: number | null;
  owner_id: string | null;
  views_count: number | null;
};

/**
 * What is listed on the Marketplace, newest first, for the landing page's example wall and
 * marketplace cards (the same public listing the Marketplace shows; no dates, Charles 2026-11-21:
 * "I would remove the created on date").
 */
export function usePublicWork(limit = 48): { items: PublicWork[]; loading: boolean } {
  const [items, setItems] = useState<PublicWork[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    (async () => {
      const { data, error } = await supabase
        .from("assets")
        .select("id, title, content_type, storage_path, thumbnail_path, price_cents, owner_id, views_count")
        .eq("is_public", true)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (!active) return;
      if (error || !data?.length) {
        setItems([]);
        setLoading(false);
        return;
      }
      const rows = data as Row[];
      const owners = [...new Set(rows.map((r) => r.owner_id).filter((x): x is string => Boolean(x)))];
      const { data: profiles } = owners.length
        ? await supabase.from("profiles").select("id, display_name").in("id", owners)
        : { data: [] as Array<{ id: string; display_name: string | null }> };
      if (!active) return;
      const names = new Map((profiles ?? []).map((p) => [p.id, p.display_name]));
      setItems(
        rows
          .map((r) => ({
            id: r.id,
            title: r.title || "Untitled",
            type: (r.content_type || "image").toLowerCase(),
            media: resolveAssetMedia(r),
            price: !r.price_cents || Number(r.price_cents) === 0 ? "Free" : `$${(Number(r.price_cents) / 100).toFixed(2)}`,
            creator: (r.owner_id && names.get(r.owner_id)) || "Kaizora creator",
            views: Math.max(0, Number(r.views_count) || 0),
          }))
          .filter((w) => w.media.kind !== "none"),
      );
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [limit]);
  return { items, loading };
}
