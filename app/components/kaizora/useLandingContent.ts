"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

/**
 * Live marketplace content for the landing page.
 *
 * Lifted verbatim out of the previous app/page.tsx when the outer pages were
 * restyled — the query, the creator ranking, the featured-drop selection and
 * the demo fallback all behave exactly as they did before. Only the markup
 * that consumes it changed.
 */

export type BrowseItem = {
  id: string;
  title: string;
  model: string;
  type: string;
  price: string;
  author: string;
  image: string | null;
  mediaKind: "image" | "video" | "audio" | "text" | "code";
  mediaSrc?: string | null;
  hasThumbnail?: boolean;
};

export type FeaturedDropItem = {
  id: string;
  title: string;
  description: string;
  model: string;
  price: string;
  creatorName: string;
  contentType: string;
  image: string | null;
  purchaseCount: number;
};

export const CATEGORIES = ["All", "Images", "Text", "Video", "Audio", "Code"];

/** Shown only when the marketplace query returns nothing. */
const fallbackBrowseItems: BrowseItem[] = [
  {
    id: "browse-mission-to-mars-free",
    title: "Mission to mars",
    model: "GPT-4",
    type: "Image",
    price: "Free",
    author: "Bill",
    image:
      "https://images.unsplash.com/photo-1446776811953-b23d57bd21aa?auto=format&fit=crop&w=1200&q=80",
    mediaKind: "image",
    mediaSrc: null,
    hasThumbnail: true,
  },
  {
    id: "browse-who-think-they-can-win",
    title: "Who think they can win",
    model: "GPT-4",
    type: "Image",
    price: "$4.99",
    author: "Bill",
    image:
      "https://images.unsplash.com/photo-1511497584788-876760111969?auto=format&fit=crop&w=1200&q=80",
    mediaKind: "image",
    mediaSrc: null,
    hasThumbnail: true,
  },
  {
    id: "browse-hamburger-free",
    title: "Hamburger",
    model: "GPT-4",
    type: "Image",
    price: "Free",
    author: "Bill",
    image:
      "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=1200&q=80",
    mediaKind: "image",
    mediaSrc: null,
    hasThumbnail: true,
  },
  {
    id: "browse-mission-to-mars-five",
    title: "Mission to mars",
    model: "GPT-4",
    type: "Image",
    price: "$5",
    author: "Bill",
    image:
      "https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=1200&q=80",
    mediaKind: "image",
    mediaSrc: null,
    hasThumbnail: true,
  },
  {
    id: "browse-kaela-free",
    title: "Kaela",
    model: "GPT-4",
    type: "Image",
    price: "Free",
    author: "Bill",
    image:
      "https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=1200&q=80",
    mediaKind: "image",
    mediaSrc: null,
    hasThumbnail: true,
  },
  {
    id: "browse-best-content-free",
    title: "Best Content",
    model: "GPT-3.5",
    type: "Image",
    price: "Free",
    author: "Bill",
    image:
      "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1200&q=80",
    mediaKind: "image",
    mediaSrc: null,
    hasThumbnail: true,
  },
];

/** Shown only when the marketplace yields no drop with usable artwork. */
const fallbackFeaturedDrops: FeaturedDropItem[] = [
  {
    id: "drop-remixed-clip",
    title: "1773693521258.mp4 (Remixed)",
    description: "Remixed with Vid2Vid — Luma Modify Video",
    model: "AI Content",
    price: "Free",
    creatorName: "Test",
    contentType: "Video",
    image:
      "https://images.unsplash.com/photo-1535016120720-0bb21e8a9c5b?auto=format&fit=crop&w=800&q=80",
    purchaseCount: 0,
  },
  {
    id: "drop-the-watcher",
    title: "The Watcher",
    description: "Cybernetic owl perched on metal branch",
    model: "ChatGPT",
    price: "$60.00",
    creatorName: "Testing",
    contentType: "Image",
    image:
      "https://images.unsplash.com/photo-1473445292566-25d9e2aab3b2?auto=format&fit=crop&w=800&q=80",
    purchaseCount: 0,
  },
  {
    id: "drop-mars-colony",
    title: "Mars Colony",
    description: "Mining working walking across the martian landscape",
    model: "ChatGPT",
    price: "$3.00",
    creatorName: "Testing",
    contentType: "Image",
    image:
      "https://images.unsplash.com/photo-1614728263952-7ea790faef03?auto=format&fit=crop&w=800&q=80",
    purchaseCount: 0,
  },
];

function storageUrl(path?: string | null) {
  if (!path) return null;
  const { data } = supabase.storage.from("assets").getPublicUrl(path);
  return data.publicUrl;
}

export function useLandingContent(activeCategory: string) {
  const [marketplaceItems, setMarketplaceItems] = useState<BrowseItem[]>([]);
  const [featuredDrops, setFeaturedDrops] =
    useState<FeaturedDropItem[]>(fallbackFeaturedDrops);
  const [marketplaceLoading, setMarketplaceLoading] = useState(true);

  useEffect(() => {
    async function loadMarketplaceContent() {
      setMarketplaceLoading(true);

      // Query published assets directly — no listings wrapper
      const { data, error } = await supabase
        .from("assets")
        .select("*")
        .eq("is_public", true)
        .order("created_at", { ascending: false })
        .limit(18);

      if (error || !data?.length) {
        setMarketplaceItems([]);
        setFeaturedDrops(fallbackFeaturedDrops);
        setMarketplaceLoading(false);
        return;
      }

      const creatorIds = [
        ...new Set(data.map((asset: any) => asset.owner_id).filter(Boolean)),
      ];
      const assetIds = data.map((asset: any) => asset.id);

      const [{ data: profiles }, purchaseCountRes] = await Promise.all([
        creatorIds.length
          ? supabase
              .from("profiles")
              .select("id, display_name, created_at")
              .in("id", creatorIds)
          : Promise.resolve({ data: [] as any[] }),
        assetIds.length
          ? fetch("/api/marketplace/purchase-counts")
              .then((r) => r.json())
              .catch(() => ({ counts: {} }))
          : Promise.resolve({ counts: {} }),
      ]);

      const profileLookup = new Map(
        (profiles ?? []).map((profile: any) => [profile.id, profile]),
      );
      const purchaseCountMap: Record<string, number> =
        purchaseCountRes?.counts ?? {};

      const creatorStats = new Map<
        string,
        {
          creatorName: string;
          joinedAt: number;
          firstAssetAt: number;
          publicAssetCount: number;
          totalPurchases: number;
        }
      >();

      data.forEach((asset: any) => {
        if (!asset.owner_id) return;

        const profile = profileLookup.get(asset.owner_id);
        const assetCreatedAt = Date.parse(asset.created_at || "");
        const joinedAt = Date.parse(profile?.created_at || "");
        const purchaseCount = purchaseCountMap[asset.id] ?? 0;
        const existing = creatorStats.get(asset.owner_id);

        creatorStats.set(asset.owner_id, {
          creatorName: profile?.display_name || "KAIZORA Creator",
          joinedAt: Number.isNaN(joinedAt) ? Number.MAX_SAFE_INTEGER : joinedAt,
          firstAssetAt: existing
            ? Math.min(
                existing.firstAssetAt,
                Number.isNaN(assetCreatedAt)
                  ? Number.MAX_SAFE_INTEGER
                  : assetCreatedAt,
              )
            : Number.isNaN(assetCreatedAt)
              ? Number.MAX_SAFE_INTEGER
              : assetCreatedAt,
          publicAssetCount: (existing?.publicAssetCount ?? 0) + 1,
          totalPurchases: (existing?.totalPurchases ?? 0) + purchaseCount,
        });
      });

      const rankedCreatorIds = Array.from(creatorStats.entries())
        .sort((a, b) => {
          const left = a[1];
          const right = b[1];

          if (right.totalPurchases !== left.totalPurchases) {
            return right.totalPurchases - left.totalPurchases;
          }
          if (right.publicAssetCount !== left.publicAssetCount) {
            return right.publicAssetCount - left.publicAssetCount;
          }
          if (left.joinedAt !== right.joinedAt) {
            return left.joinedAt - right.joinedAt;
          }
          return left.firstAssetAt - right.firstAssetAt;
        })
        .map(([creatorId]) => creatorId);

      const topCreatorIds = new Set(rankedCreatorIds.slice(0, 4));

      const formatted: BrowseItem[] = data
        .map((asset: any) => {
          const profile = profileLookup.get(asset.owner_id);
          const title = asset.title || "Untitled";
          const type = asset.content_type || "Image";
          const normalizedType = String(type).toLowerCase();
          const model = asset.ai_model || "AI Content";
          const price =
            !asset.price_cents || Number(asset.price_cents) === 0
              ? "Free"
              : `$${(Number(asset.price_cents) / 100).toFixed(2)}`;
          const imagePath =
            normalizedType === "image"
              ? asset.storage_path || asset.thumbnail_path
              : asset.thumbnail_path;
          const image = storageUrl(imagePath);
          const mediaSrc = storageUrl(asset.storage_path);
          const mediaKind: BrowseItem["mediaKind"] =
            normalizedType === "video" ||
            normalizedType === "audio" ||
            normalizedType === "text" ||
            normalizedType === "code"
              ? normalizedType
              : "image";

          return {
            id: asset.id,
            title,
            model,
            type,
            price,
            author: profile?.display_name || "KAIZORA Creator",
            image,
            mediaKind,
            mediaSrc,
            hasThumbnail: !!asset.thumbnail_path,
          };
        })
        .slice(0, 6);

      const featuredSource = data.filter((asset: any) => {
        const type = String(asset.content_type || "").toLowerCase();
        const imagePath =
          type === "image"
            ? asset.storage_path || asset.thumbnail_path
            : asset.thumbnail_path;

        return topCreatorIds.has(asset.owner_id) && !!imagePath;
      });

      const fallbackFeaturedSource = data.filter((asset: any) => {
        const type = String(asset.content_type || "").toLowerCase();
        const imagePath =
          type === "image"
            ? asset.storage_path || asset.thumbnail_path
            : asset.thumbnail_path;
        return !!imagePath;
      });

      const featuredPool =
        featuredSource.length >= 3 ? featuredSource : fallbackFeaturedSource;

      const featuredFormatted: FeaturedDropItem[] = featuredPool
        .sort((left: any, right: any) => {
          const leftStats = creatorStats.get(left.owner_id);
          const rightStats = creatorStats.get(right.owner_id);
          const leftPurchases = purchaseCountMap[left.id] ?? 0;
          const rightPurchases = purchaseCountMap[right.id] ?? 0;

          if (rightPurchases !== leftPurchases) {
            return rightPurchases - leftPurchases;
          }
          if (
            (rightStats?.totalPurchases ?? 0) !== (leftStats?.totalPurchases ?? 0)
          ) {
            return (rightStats?.totalPurchases ?? 0) - (leftStats?.totalPurchases ?? 0);
          }
          return (
            Date.parse(right.created_at || "") - Date.parse(left.created_at || "")
          );
        })
        .slice(0, 6)
        .map((asset: any) => {
          const profile = profileLookup.get(asset.owner_id);
          const purchaseCount = purchaseCountMap[asset.id] ?? 0;
          const price =
            !asset.price_cents || Number(asset.price_cents) === 0
              ? "Free"
              : `$${(Number(asset.price_cents) / 100).toFixed(2)}`;
          const normalizedType = String(asset.content_type || "image").toLowerCase();
          const imagePath =
            normalizedType === "image"
              ? asset.storage_path || asset.thumbnail_path
              : asset.thumbnail_path;
          const descriptionSource =
            asset.description ||
            (Array.isArray(asset.tags) && asset.tags.length > 0
              ? asset.tags.join(" • ")
              : "Marketplace-ready creative asset from a proven KAIZORA seller.");

          return {
            id: asset.id,
            title: asset.title || "Untitled",
            description: String(descriptionSource).slice(0, 110),
            model: asset.ai_model || "AI Content",
            price,
            creatorName: profile?.display_name || "KAIZORA Creator",
            contentType:
              normalizedType.charAt(0).toUpperCase() + normalizedType.slice(1),
            image: storageUrl(imagePath),
            purchaseCount,
          };
        });

      setMarketplaceItems(formatted);
      setFeaturedDrops(
        featuredFormatted.length > 0 ? featuredFormatted : fallbackFeaturedDrops,
      );
      setMarketplaceLoading(false);
    }

    loadMarketplaceContent();
  }, []);

  const visibleBrowseItems = useMemo(() => {
    if (marketplaceLoading && marketplaceItems.length === 0) return [];

    const sourceItems =
      marketplaceItems.length > 0 ? marketplaceItems : fallbackBrowseItems;
    if (activeCategory === "All") return sourceItems;

    const selectedType =
      activeCategory === "Images" ? "Image" : activeCategory.slice(0, -1);

    return sourceItems.filter(
      (item) => item.type?.toLowerCase() === selectedType.toLowerCase(),
    );
  }, [activeCategory, marketplaceItems, marketplaceLoading]);

  return { visibleBrowseItems, featuredDrops, marketplaceLoading };
}
