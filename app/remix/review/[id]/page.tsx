"use client";

import type { LooseRow } from "@/app/remix/legacyTypes";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import {
  Save,
  Store,
  Download,
  Music,
  Sparkles,
  Lock,
  Loader2,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { normalizeLicenseSlug, type LicenseSlug } from "@/lib/licenses";
import { showGlobalToast } from "@/lib/globalToast";
import { authJsonHeaders } from "@/lib/remix/clientAuth";

const LICENSE_RANK: Record<LicenseSlug, number> = {
  personal: 0,
  commercial: 1,
  "royalty-free": 2,
};

declare global {
  interface Window {
    __kaizoraDecisionLayerDrafts?: Record<string, LooseRow>;
  }
}

export default function ReviewPage() {
  const router = useRouter();
  const params = useParams();
  const assetId = params?.id as string;

  const [loading, setLoading] = useState(true);
  const [asset, setAsset] = useState<LooseRow>(null);
  const [saving, setSaving] = useState(false);
  const [listingToMarketplace, setListingToMarketplace] = useState(false);
  const [remixData, setRemixData] = useState<LooseRow>(null);

  function logRemixMarketplace(tag: string, data?: LooseRow) {
    try {
      console.info(`[remix review] ${tag}`, data ?? {});
      fetch("/api/debug/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: `[remix review] ${tag}`, data }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Ignore logging failures so the UX path never breaks on diagnostics.
    }
  }

  useEffect(() => {
    async function loadData() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        router.push("/login?redirectTo=/remix");
        return;
      }

      if (assetId === "new") {
        // Decision Layer mode — build asset from session
        try {
          const raw = sessionStorage.getItem("kaizora_remix_session");
          if (raw) {
            const session = JSON.parse(raw);
            const firstFile = session.uploadedAssets?.[0];
            const contentType = firstFile?.content_type?.startsWith("video/")
              ? "video"
              : firstFile?.content_type?.startsWith("audio/")
                ? "audio"
                : "image";
            const tempUrl = firstFile
              ? `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/decision-layer-temp/${firstFile.storagePath}`
              : null;

            setAsset({
              id: "new",
              title: firstFile?.name || "Decision Layer Content",
              content_type: contentType,
              storage_path: null,
              _tempStorageUrl: tempUrl,
            });
          }
        } catch (e) {
          console.error("Session load error:", e);
        }
      } else {
        const { data: assetData } = await supabase
          .from("assets")
          .select("*")
          .eq("id", assetId)
          .single();
        if (!assetData) {
          router.push("/remix");
          return;
        }
        setAsset(assetData);
      }

      const saved = sessionStorage.getItem(`remix_${assetId}`);
      if (saved) setRemixData(JSON.parse(saved));

      setLoading(false);
    }
    if (assetId) loadData();
  }, [assetId, router]);

  function storageUrl(path?: string | null) {
    if (asset?._tempStorageUrl) return asset._tempStorageUrl;
    if (!path) return null;
    return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/assets/${path}`;
  }

  const detectContentType = (
    url: string,
    originalType: string,
    aiMode?: string,
  ) => {
    if (aiMode === "video" || aiMode === "vid2vid") return "video";
    if (aiMode === "audio" || aiMode === "aud2aud") return "audio";

    const u = url.toLowerCase();
    if (u.includes(".mp4") || u.includes("video")) return "video";
    if (u.includes(".mp3") || u.includes(".wav") || u.includes("audio"))
      return "audio";
    if (originalType === "video" || originalType === "audio") {
      return originalType;
    }
    return "image";
  };

  // Works out the lineage tags for a remix of the current source asset.
  //  - Commercial source  → origin stays the ORIGINAL creator, locked to Commercial
  //  - Royalty-Free source → the remixer becomes the new origin, not locked
  //  - Own asset           → inherit the asset's own tags
  //  - "new" / Decision Layer → the remixer is the origin
  async function computeLineage(
    userId: string,
  ): Promise<{ originCreatorId: string; originLicense: string | null }> {
    let originCreatorId: string = userId;
    let originLicense: string | null = null;

    if (assetId !== "new" && asset) {
      if (asset.owner_id === userId) {
        originCreatorId = asset.origin_creator_id || userId;
        originLicense = asset.origin_license || null;
        logRemixMarketplace("compute_lineage.owner_asset", {
          assetId: asset.id,
          userId,
          originCreatorId,
          originLicense,
        });
      } else {
        let purchasedLicenses: LooseRow[] | null = null;
        let purchasedLicensesError: LooseRow = null;

        const preferredPurchasedLicensesQuery = await supabase
          .from("purchased_licenses")
          .select("license_slug, license_type_id")
          .eq("buyer_id", userId)
          .eq("asset_id", asset.id);

        purchasedLicenses = preferredPurchasedLicensesQuery.data;
        purchasedLicensesError = preferredPurchasedLicensesQuery.error;

        if (
          preferredPurchasedLicensesQuery.error &&
          /license_slug/i.test(preferredPurchasedLicensesQuery.error.message || "")
        ) {
          const fallbackPurchasedLicensesQuery = await supabase
            .from("purchased_licenses")
            .select("license_type_id")
            .eq("buyer_id", userId)
            .eq("asset_id", asset.id);

          purchasedLicenses = fallbackPurchasedLicensesQuery.data;
          purchasedLicensesError = fallbackPurchasedLicensesQuery.error;

          logRemixMarketplace("compute_lineage.purchased_licenses_fallback", {
            assetId: asset.id,
            userId,
            fallback: "license_type_id_only",
            initialMessage: preferredPurchasedLicensesQuery.error.message,
            fallbackMessage:
              fallbackPurchasedLicensesQuery.error?.message || null,
          });
        }

        if (purchasedLicensesError) {
          logRemixMarketplace("compute_lineage.purchased_licenses_error", {
            assetId: asset.id,
            userId,
            message: purchasedLicensesError.message,
          });
        }

        const normalizedPurchasedSlugs = Array.from(
          new Set(
            (purchasedLicenses || [])
              .map((row: LooseRow) => normalizeLicenseSlug(row?.license_slug))
              .filter(Boolean),
          ),
        ) as LicenseSlug[];

        const licenseTypeIds = Array.from(
          new Set(
            (purchasedLicenses || [])
              .map((row: LooseRow) => row?.license_type_id)
              .filter(Boolean),
          ),
        );

        const { data: licenseTypeRows, error: licenseTypesError } =
          licenseTypeIds.length > 0
            ? await supabase
                .from("license_types")
                .select("id, slug")
                .in("id", licenseTypeIds)
            : { data: [], error: null as LooseRow };

        if (licenseTypesError) {
          logRemixMarketplace("compute_lineage.license_types_error", {
            assetId: asset.id,
            userId,
            licenseTypeIds,
            message: licenseTypesError.message,
          });
        }

        const slugByLicenseTypeId = new Map(
          (licenseTypeRows || []).map((row: LooseRow) => [
            row.id,
            normalizeLicenseSlug(row.slug),
          ]),
        );

        let strongestHeldLicense: LicenseSlug | null = null;
        for (const licenseRow of purchasedLicenses || []) {
          const directSlug = normalizeLicenseSlug(
            (licenseRow as LooseRow)?.license_slug,
          ) as LicenseSlug | undefined;
          const joinedSlug = slugByLicenseTypeId.get(
            (licenseRow as LooseRow)?.license_type_id,
          ) as LicenseSlug | undefined;
          const slug = directSlug || joinedSlug;
          if (
            slug &&
            (strongestHeldLicense === null ||
              LICENSE_RANK[slug] > LICENSE_RANK[strongestHeldLicense])
          ) {
            strongestHeldLicense = slug;
          }
        }

        if (strongestHeldLicense === "commercial") {
          originCreatorId = asset.origin_creator_id || asset.owner_id;
          originLicense = "commercial";
        } else {
          originCreatorId = userId;
          originLicense = null;
        }

        logRemixMarketplace("compute_lineage.foreign_asset", {
          assetId: asset.id,
          userId,
          assetOwnerId: asset.owner_id,
          assetOriginCreatorId: asset.origin_creator_id || null,
          assetOriginLicense: asset.origin_license || null,
          purchasedLicenseSlugsDirect: normalizedPurchasedSlugs,
          purchasedLicenseTypeIds: licenseTypeIds,
          purchasedLicenseSlugs: (licenseTypeRows || []).map((row: LooseRow) => ({
            id: row.id,
            slug: row.slug,
          })),
          strongestHeldLicense,
          originCreatorId,
          originLicense,
        });
      }
    }

    return { originCreatorId, originLicense };
  }

  // Saving runs on the server (/api/remix/save), which re-checks remix rights
  // and derives lineage itself, so neither can be skipped from the browser.
  const handleSaveToLibrary = async () => {
    if (saving) return;
    setSaving(true);
    logRemixMarketplace("save_to_library.clicked", {
      assetId,
      sourceAssetId: asset?.id ?? null,
      sourceAssetTitle: asset?.title ?? null,
      hasGeneratedUrl: !!remixData?.generatedUrl,
    });
    try {
      if (!remixData?.generatedUrl) {
        throw new Error("Missing generated output. Generate the remix again and retry.");
      }

      const { generatedUrl, ...details } = remixData;
      const res = await fetch("/api/remix/save", {
        method: "POST",
        headers: await authJsonHeaders(),
        body: JSON.stringify({
          sourceAssetId: assetId,
          outputUrl: generatedUrl,
          sourceContentType: asset?.content_type ?? null,
          title: assetId === "new" ? asset?.title : undefined,
          remixData: details,
        }),
      });
      const result = await res.json().catch(() => null);

      if (!res.ok || !result?.success) {
        throw new Error(result?.error || "Failed to save the remix. Please try again.");
      }

      logRemixMarketplace("save_to_library.inserted", {
        assetId,
        sourceAssetId: asset?.id ?? null,
        derivedAssetId: result.assetId ?? null,
      });

      sessionStorage.removeItem(`remix_${assetId}`);
      router.push("/library");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to save the remix. Please try again.";
      logRemixMarketplace("save_to_library.failed", {
        assetId,
        sourceAssetId: asset?.id ?? null,
        message,
      });
      showGlobalToast("error", message);
      setSaving(false);
    }
  };

  const handleListOnMarketplace = async () => {
    if (saving || listingToMarketplace) return;

    setListingToMarketplace(true);
    showGlobalToast("success", "Preparing your marketplace draft...");
    logRemixMarketplace("list_on_marketplace.clicked", {
      assetId,
      sourceAssetId: asset?.id ?? null,
      sourceAssetTitle: asset?.title ?? null,
      hasGeneratedUrl: !!remixData?.generatedUrl,
      aiMode: remixData?.aiMode ?? null,
      modelLabel: remixData?.modelLabel ?? null,
    });

    try {
      if (!asset) {
        throw new Error("Source asset is still loading.");
      }

      const generatedUrl = remixData?.generatedUrl;
      if (!generatedUrl) {
        throw new Error("Missing generated remix output. Generate the remix again and retry.");
      }

      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        throw new Error("Your session expired. Please sign in again.");
      }

      const contentType = detectContentType(
        generatedUrl,
        asset.content_type,
        remixData?.aiMode,
      );

      let lineage: {
        originCreatorId: string;
        originLicense: string | null;
      } | null = null;

      try {
        lineage = await computeLineage(user.id);
      } catch (error) {
        logRemixMarketplace("list_on_marketplace.lineage_failed", {
          assetId,
          sourceAssetId: asset.id,
          userId: user.id,
          message: error instanceof Error ? error.message : "Unknown lineage error",
        });
      }

      const draftId = `remix-marketplace-${Date.now()}`;
      const draftExt =
        contentType === "video" ? "mp4" : contentType === "audio" ? "mp3" : "png";
      const draftMime =
        contentType === "video"
          ? "video/mp4"
          : contentType === "audio"
            ? "audio/mpeg"
            : "image/png";

      if (typeof window !== "undefined") {
        if (!window.__kaizoraDecisionLayerDrafts) {
          window.__kaizoraDecisionLayerDrafts = {};
        }

        window.__kaizoraDecisionLayerDrafts[draftId] = {
          uploadedFiles: [
            {
              name: `remixed_${asset.title}.${draftExt}`,
              type: draftMime,
              url: generatedUrl,
            },
          ],
        };
      }

      const decisionLayerData = {
        draftId,
        evaluation: {
          title: `${asset.title} (Remixed)`,
          reason: `Remixed with ${remixData?.modeLabel || "AI"} using ${remixData?.modelLabel || ""}${remixData?.prompt ? ". Prompt: " + remixData.prompt : ""}`,
          honestPricing: {
            low: remixData?.price || 2.99,
          },
          suggestions: [],
        },
        context: {
          contentType,
          targetAudience: "",
          qualityLevel: remixData?.quality || "balanced",
        },
        uploadedFiles: [
          {
            name: `remixed_${asset.title}.${draftExt}`,
            type: draftMime,
          },
        ],
        lineage,
        remixMetadata: {
          isRemix: assetId !== "new",
          remixType: assetId !== "new" ? "ai_regenerate" : null,
          remixData:
            assetId !== "new"
              ? {
                  originalAssetId: asset.id,
                  originalAssetTitle: asset.title,
                  sourceContentType: asset.content_type,
                  ...remixData,
                }
              : null,
        },
      };

      sessionStorage.removeItem("decisionLayerData");
      sessionStorage.setItem(
        "decisionLayerData",
        JSON.stringify(decisionLayerData),
      );

      logRemixMarketplace("list_on_marketplace.session_stored", {
        assetId,
        sourceAssetId: asset.id,
        userId: user.id,
        contentType,
        lineage,
        draftId: decisionLayerData.draftId,
      });

      showGlobalToast("success", "Opening marketplace draft...");
      router.push("/creator/assets/create");
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Could not open the marketplace draft.";

      console.error("[remix review] list_on_marketplace failed", error);
      logRemixMarketplace("list_on_marketplace.failed", {
        assetId,
        sourceAssetId: asset?.id ?? null,
        message,
      });
      showGlobalToast("error", message);
    } finally {
      setListingToMarketplace(false);
    }
  };

  const handleDownload = async () => {
    if (!remixData?.generatedUrl) return;
    try {
      const response = await fetch(remixData.generatedUrl);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const contentType = detectContentType(
        remixData.generatedUrl,
        asset.content_type,
        remixData?.aiMode,
      );
      a.download = `remixed_${asset.title || "asset"}.${contentType === "video" ? "mp4" : contentType === "audio" ? "mp3" : "png"}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch {
      showGlobalToast("error", "Download failed");
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen text-white p-3 md:p-8">
        <Skeleton className="h-6 md:h-8 w-36 md:w-48 bg-white/10 mb-4 md:mb-8" />
        <div className="grid md:grid-cols-2 gap-3 md:gap-8">
          <Skeleton className="h-48 md:h-96 bg-white/10" />
          <Skeleton className="h-48 md:h-96 bg-white/10" />
        </div>
      </div>
    );
  }

  if (!asset) return null;

  const imageUrl = storageUrl(asset.storage_path);
  const generatedUrl = remixData?.generatedUrl;
  const contentType = generatedUrl
    ? detectContentType(generatedUrl, asset.content_type, remixData?.aiMode)
    : "image";

  return (
    <div className="min-h-screen md:h-screen text-white flex flex-col overflow-auto md:overflow-hidden" data-lenis-prevent>
      {/* 3 Panel Layout */}
      <div className="flex-1 flex flex-col md:flex-row gap-0 md:overflow-hidden">
        {/* LEFT PANEL — Original */}
        <div className="md:flex-1 border-b md:border-b-0 md:border-r border-white/10 flex flex-col">
          <div className="px-3 md:px-4 py-2 md:py-3 border-b border-white/10">
            <p className="text-[11px] uppercase tracking-widest text-gray-400">
              Original
            </p>
            <p className="text-xs text-white font-medium mt-0.5 truncate">
              {asset.title}
            </p>
            <p className="text-[11px] text-gray-400">{asset.content_type}</p>
          </div>
          <div className="flex items-center justify-center p-3 md:p-4 bg-white/[0.02]">
            <div className="w-full max-w-xs aspect-square bg-[#121214] border border-white/10 overflow-hidden mx-auto rounded-2xl">
              {asset.content_type === "image" && imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- short-lived signed storage links, not optimisable by next/image
                <img
                  src={imageUrl}
                  alt="Original"
                  className="w-full h-full object-cover"
                />
              ) : asset.content_type === "video" && imageUrl ? (
                <video
                  src={imageUrl}
                  className="media-preview-video"
                  muted
                  loop
                  autoPlay
                  playsInline
                />
              ) : asset.content_type === "audio" && imageUrl ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-4 p-6">
                  <div className="w-16 h-16 bg-[#121214] border border-white/10 flex items-center justify-center rounded-2xl">
                    <Music className="w-8 h-8 text-red-500" />
                  </div>
                  <p className="text-[11px] text-gray-400 truncate max-w-full">
                    {asset.title}
                  </p>
                  <audio
                    src={imageUrl}
                    controls
                    className="w-full h-10"
                    style={{ filter: "invert(1) hue-rotate(180deg)" }}
                  />
                </div>
              ) : (
                <div className="w-full h-full flex items-center justify-center text-3xl">
                  📦
                </div>
              )}
            </div>
          </div>
        </div>

        {/* MIDDLE PANEL — Result */}
        <div className="md:flex-1 border-b md:border-b-0 md:border-r border-white/10 flex flex-col">
          <div className="px-3 md:px-4 py-2 md:py-3 border-b border-white/10 flex items-center gap-2">
            <p className="text-[11px] uppercase tracking-widest text-gray-400 flex-1">
              AI Result
            </p>
            {remixData?.modelLabel && (
              <div className="flex items-center gap-1 px-2 py-1 bg-red-600/10 border border-red-600/30 text-[11px] text-red-400 uppercase tracking-wider rounded-2xl">
                <Sparkles className="w-2.5 h-2.5" />
                {remixData.modelLabel}
              </div>
            )}
            {remixData?.modeLabel && (
              <div className="px-2 py-1 bg-[#121214] border border-white/10 text-[11px] text-gray-400 uppercase tracking-wider rounded-2xl">
                {remixData.modeLabel}
              </div>
            )}
          </div>
          <div className="flex items-center justify-center p-3 md:p-6 bg-white/[0.02]">
            {generatedUrl ? (
              contentType === "video" ? (
                <video
                  src={generatedUrl}
                  controls
                  className="max-w-sm max-h-96 object-contain border border-white/10"
                  crossOrigin="anonymous"
                />
              ) : contentType === "audio" ? (
                <div className="w-full max-w-md flex flex-col gap-4">
                  <div className="border border-white/10 bg-black/60 rounded-2xl">
                    <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10">
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 bg-red-600" />
                        <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-400">
                          Audio Result
                        </span>
                      </div>
                    </div>
                    <div className="p-4 flex flex-col items-center gap-4">
                      <div className="w-14 h-14 bg-[#121214] border border-white/10 flex items-center justify-center rounded-2xl">
                        <Music className="w-7 h-7 text-red-500" />
                      </div>
                      <audio
                        src={generatedUrl}
                        controls
                        className="w-full h-10"
                        style={{ filter: "invert(1) hue-rotate(180deg)" }}
                      />
                    </div>
                    <div className="flex items-center gap-1 px-3 py-2.5 border-t border-white/10">
                      <button
                        onClick={handleDownload}
                        className="flex items-center gap-1.5 px-3 h-9 bg-white/5 hover:bg-white/10 border border-white/10 hover:border-white/20 text-gray-400 hover:text-white text-[11px] uppercase tracking-wider transition-colors rounded-xl"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- short-lived signed storage links, not optimisable by next/image
                <img
                  src={generatedUrl}
                  alt="Generated"
                  className="max-w-sm max-h-96 object-contain border border-white/[0.08]"
                  crossOrigin="anonymous"
                />
              )
            ) : (
              <div className="text-gray-400 text-xs">No result</div>
            )}
          </div>
          <div className="px-4 py-3 border-t border-white/10 text-[11px] text-gray-400">
            {contentType} · AI Generated
          </div>
        </div>

        {/* RIGHT PANEL — Details + Actions */}
        <div className="md:flex-1 flex flex-col overflow-y-auto" data-lenis-prevent>
          <div className="px-3 md:px-4 py-2 md:py-3 border-b border-white/10">
            <p className="text-[11px] uppercase tracking-widest text-gray-400">
              Details & Actions
            </p>
          </div>

          <div className="flex-1 overflow-y-auto" data-lenis-prevent>
            {/* Generation Details */}
            <div className="px-4 py-4 border-b border-white/10 space-y-0 divide-y divide-white/10">
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[11px] text-gray-500">Mode</span>
                <span className="text-[11px] text-white font-medium">
                  {remixData?.modeLabel || "—"}
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[11px] text-gray-500">Model</span>
                <span className="flex items-center gap-1 text-[11px] text-red-400 font-medium">
                  <Sparkles className="w-3 h-3" />
                  {remixData?.modelLabel || "—"}
                </span>
              </div>
              {remixData?.prompt && (
                <div className="py-2.5">
                  <span className="text-[11px] text-gray-500 block mb-1">
                    Prompt
                  </span>
                  <span className="text-[11px] text-white leading-relaxed line-clamp-4">
                    {remixData.prompt}
                  </span>
                </div>
              )}
              {remixData?.aspectRatio && contentType === "image" && (
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-[11px] text-gray-500">
                    Aspect Ratio
                  </span>
                  <span className="text-[11px] text-white">
                    {remixData.aspectRatio}
                  </span>
                </div>
              )}
              {remixData?.duration && remixData?.aiMode !== "aud2aud" && (
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-[11px] text-gray-500">Duration</span>
                  <span className="text-[11px] text-white">
                    {remixData.duration}s
                  </span>
                </div>
              )}
              {remixData?.quality && (
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-[11px] text-gray-500">Quality</span>
                  <span className="text-[11px] text-white capitalize">
                    {remixData.quality}
                  </span>
                </div>
              )}
              {remixData?.lockCharacter && (
                <div className="flex items-center justify-between py-2.5">
                  <span className="text-[11px] text-gray-500">
                    Lock Character
                  </span>
                  <span className="flex items-center gap-1 text-[11px] text-red-400">
                    <Lock className="w-3 h-3" /> On
                  </span>
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="px-4 py-4 space-y-2">
              <p className="text-[11px] uppercase tracking-widest text-gray-400 mb-3">
                Save Options
              </p>

              <button
                onClick={handleSaveToLibrary}
                disabled={saving}
                className="w-full flex items-center gap-3 px-4 py-3 bg-red-600 hover:bg-red-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer rounded-xl"
              >
                <Save className="w-4 h-4 text-white flex-shrink-0" />
                <div className="flex-1 text-left">
                  <div className="text-xs font-semibold text-white">
                    {saving ? "Saving..." : "Save to Library"}
                  </div>
                  <div className="text-[11px] text-red-200 mt-0.5">
                    Keep private in your library
                  </div>
                </div>
              </button>

              <button
                onClick={handleListOnMarketplace}
                disabled={saving || listingToMarketplace}
                className={`w-full flex items-center gap-3 px-4 py-3 border transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                  listingToMarketplace
                    ? "bg-amber-500/10 border-amber-500/40"
                    : "bg-white/5 border-white/10 hover:border-amber-500/40 hover:bg-white/10"
                }`}
              >
                {listingToMarketplace ? (
                  <Loader2 className="w-4 h-4 text-amber-400 flex-shrink-0 animate-spin" />
                ) : (
                  <Store className="w-4 h-4 text-amber-400 flex-shrink-0" />
                )}
                <div className="flex-1 text-left">
                  <div className="text-xs font-medium text-white">
                    {listingToMarketplace
                      ? "Opening Marketplace Draft..."
                      : "List on Marketplace"}
                  </div>
                  <div className="text-[11px] text-gray-500 mt-0.5">
                    {listingToMarketplace
                      ? "Saving remix details and carrying lineage..."
                      : "Sell your AI asset"}
                  </div>
                </div>
              </button>
            </div>
          </div>

          <div className="px-4 py-3 border-t border-white/10">
            <p className="text-[11px] text-gray-400 leading-relaxed">
              Original asset remains unchanged. New asset created with lineage
              tracking.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
