"use client";

import { useEffect, useState, useRef } from "react";
import { supabase } from "@/lib/supabaseClient";
import { ensureProfile } from "@/lib/ensureProfile";
import { useRouter } from "next/navigation";
import { trackUpload } from "@/lib/usageTracking";
import { getLicenseRule, normalizeLicenseSlug } from "@/lib/licenses";
import { showGlobalToast } from "@/lib/globalToast";
import { validateImageFile } from "@/lib/imageValidation";
import { COMMERCIAL_DERIVATIVE_ERROR } from "@/lib/licenseEnforcement";
import PayoutSetupBanner from "@/app/components/PayoutSetupBanner";
import { createVideoThumbnailFromFile } from "@/lib/videoThumbnail";
import { formatBytes } from "@/lib/agency/media";
import { useObjectUrl } from "@/lib/useObjectUrl";
import CategoryPicker from "@/app/components/CategoryPicker";
import BlueprintEditor from "@/app/components/BlueprintEditor";
import { contentTypeForCategory } from "@/lib/marketplaceCategories";
import {
  blueprintDraftToPayload,
  validateBlueprintDraft,
  type BlueprintDraft,
} from "@/lib/blueprints";
import {
  Upload,
  SpinnerGap,
  Image as ImageIcon,
  FileVideo,
  MusicNote,
  FileText,
  Code as CodeIcon,
  File as FileIcon,
  Check,
  X,
  MagicWand,
} from "phosphor-react";

declare global {
  interface Window {
    __kaizoraDecisionLayerDrafts?: Record<string, any>;
  }
}
//
// Add this custom hook after imports

//
export default function CreateAssetPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  // Lineage tags carried in from a remix's "List on Marketplace" button.
  // null = fresh original (uploader is the origin creator).
  const lineageRef = useRef<{
    originCreatorId: string;
    originLicense: string | null;
  } | null>(null);
  const remixListingRef = useRef<{
    isRemix: boolean;
    remixType: string | null;
    remixData: Record<string, any> | null;
  } | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [contentType, setContentType] = useState("image");
  const [file, setFile] = useState<File | null>(null);
  const [thumbnail, setThumbnail] = useState<File | null>(null);
  const fileUrl = useObjectUrl(file);
  const thumbnailUrl = useObjectUrl(thumbnail);
  const [price, setPrice] = useState("");
  const [aiModel, setAiModel] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<any>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [automationEnabled, setAutomationEnabled] = useState(false);
  const [licenseTypes, setLicenseTypes] = useState<any[]>([]);
  const [selectedLicenses, setSelectedLicenses] = useState<Record<string, any>>(
    {},
  );
  const [loadingLicenses, setLoadingLicenses] = useState(true);
  const contentTypes = [
    { value: "image", label: "Image", icon: ImageIcon },
    { value: "video", label: "Video", icon: FileVideo },
    { value: "audio", label: "Audio", icon: MusicNote },
    { value: "text", label: "Text", icon: FileText },
    { value: "code", label: "Code", icon: CodeIcon },
    { value: "other", label: "Other", icon: FileIcon },
  ];

  // Optional blueprint, saved once the asset row exists. null = none attached.
  const [blueprintDraft, setBlueprintDraft] = useState<BlueprintDraft | null>(
    null,
  );

  // Category state
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [selectedSubcategory, setSelectedSubcategory] = useState<string>("");
  const [categoryError, setCategoryError] = useState(false);

  function logCreateAsset(tag: string, data?: any) {
    try {
      console.info(`[create asset] ${tag}`, data ?? {});
      fetch("/api/debug/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: `[create asset] ${tag}`, data }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Ignore debug logging failures.
    }
  }

  function buildSingleLicenseSelection(licenseSlug: string) {
    const normalizedTarget = normalizeLicenseSlug(licenseSlug);
    const matchingLicense = licenseTypes.find(
      (license) => normalizeLicenseSlug(license.slug) === normalizedTarget,
    );

    if (!matchingLicense) return null;

    return {
      [matchingLicense.id]: {
        license_type_id: matchingLicense.id,
        price_override: null,
        is_available: true,
      },
    };
  }

  function normalizeLineagePayload(lineage: any): {
    originCreatorId: string;
    originLicense: string | null;
  } | null {
    if (!lineage || typeof lineage !== "object") return null;

    const originCreatorId =
      lineage.originCreatorId ||
      lineage.origin_creator_id ||
      lineage.originCreatorID ||
      null;
    const originLicense = normalizeLicenseSlug(
      lineage.originLicense || lineage.origin_license || null,
    );

    if (!originCreatorId) return null;

    return {
      originCreatorId,
      originLicense: originLicense === "commercial" ? "commercial" : null,
    };
  }

  function getMarketplaceRemixSelection() {
    const normalizedLineage = normalizeLineagePayload(lineageRef.current);
    if (normalizedLineage?.originLicense !== "commercial") {
      return selectedLicenses;
    }

    const commercialOnlySelection = buildSingleLicenseSelection("commercial");
    return commercialOnlySelection || selectedLicenses;
  }

  async function recomputeRemixLineageForSubmit() {
    const remixMetadata = remixListingRef.current;
    const originalAssetId = remixMetadata?.remixData?.originalAssetId;
    if (!user || !remixMetadata?.isRemix || !originalAssetId) {
      return normalizeLineagePayload(lineageRef.current);
    }

    const { data: originalAsset, error: assetError } = await supabase
      .from("assets")
      .select("id, owner_id, origin_creator_id, origin_license")
      .eq("id", originalAssetId)
      .maybeSingle();

    if (assetError) {
      logCreateAsset("submit.lineage_asset_lookup_failed", {
        userId: user.id,
        originalAssetId,
        message: assetError.message,
      });
      return normalizeLineagePayload(lineageRef.current);
    }

    if (!originalAsset) {
      logCreateAsset("submit.lineage_asset_missing", {
        userId: user.id,
        originalAssetId,
      });
      return normalizeLineagePayload(lineageRef.current);
    }

    if (originalAsset.owner_id === user.id) {
      return {
        originCreatorId: originalAsset.origin_creator_id || user.id,
        originLicense: normalizeLicenseSlug(originalAsset.origin_license || null),
      };
    }

    const {
      data: { session },
    } = await supabase.auth.getSession();

    const remixRightsResponse = await fetch(
      `/api/assets/${originalAssetId}/remix-rights`,
      {
        headers: session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : undefined,
      },
    );

    const remixRightsPayload = await remixRightsResponse.json().catch(() => null);

    if (!remixRightsResponse.ok) {
      logCreateAsset("submit.lineage_remix_rights_failed", {
        userId: user.id,
        originalAssetId,
        status: remixRightsResponse.status,
        message: remixRightsPayload?.error || "Unknown remix rights error",
      });
      return normalizeLineagePayload(lineageRef.current);
    }

    const heldLicense = normalizeLicenseSlug(
      remixRightsPayload?.heldLicense || null,
    );

    logCreateAsset("submit.lineage_remix_rights_loaded", {
      userId: user.id,
      originalAssetId,
      heldLicense,
      isOwner: remixRightsPayload?.isOwner ?? false,
      canRemix: remixRightsPayload?.canRemix ?? false,
    });

    if (heldLicense === "commercial") {
      return {
        originCreatorId:
          originalAsset.origin_creator_id || originalAsset.owner_id || user.id,
        originLicense: "commercial",
      };
    }

    return {
      originCreatorId: user.id,
      originLicense: null,
    };
  }

  useEffect(() => {
    async function loadUser() {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        router.replace("/login?redirectTo=/creator/assets/create");
      } else {
        setUser(data.user);

        // Load automation preference
        const { data: profile } = await supabase
          .from("profiles")
          .select("automation_enabled, auto_license_preferences")
          .eq("id", data.user.id)
          .single();

        if (profile) {
          setAutomationEnabled(profile.automation_enabled);
        }
        // Load available license types
        const { data: licenses } = await supabase
          .from("license_types")
          .select("*")
          .eq("is_active", true)
          .order("price_multiplier", { ascending: true });

        if (licenses) {
          setLicenseTypes(licenses);

          // Use user's license preferences from Settings
          if (profile?.auto_license_preferences) {
            const autoLicenses: Record<string, any> = {};

            licenses.forEach((license) => {
              if (profile.auto_license_preferences[license.slug] === true) {
                autoLicenses[license.id] = {
                  license_type_id: license.id,
                  price_override: null,
                  is_available: true,
                };
              }
            });

            // If preferences found, use them; otherwise fallback to Personal
            if (Object.keys(autoLicenses).length > 0) {
              setSelectedLicenses(autoLicenses);
            } else {
              const personalLicense = licenses.find(
                (l) => l.slug === "personal",
              );
              if (personalLicense) {
                setSelectedLicenses({
                  [personalLicense.id]: {
                    license_type_id: personalLicense.id,
                    price_override: null,
                    is_available: true,
                  },
                });
              }
            }
          }
        }
        setLoadingLicenses(false);
        loadDecisionLayerData();
      }
    }
    loadUser();
  }, []);

  useEffect(() => {
    const normalizedLineage = normalizeLineagePayload(lineageRef.current);
    if (!normalizedLineage?.originLicense || licenseTypes.length === 0) return;

    applyLineageLicenseDefaults(normalizedLineage.originLicense);
  }, [licenseTypes]);

  function detectContentTypeFromFile(selectedFile: File) {
    const mime = (selectedFile.type || "").toLowerCase();
    const ext = selectedFile.name.split(".").pop()?.toLowerCase() || "";

    if (
      mime.startsWith("image/") ||
      ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"].includes(ext)
    ) {
      return "image";
    }

    if (
      mime.startsWith("video/") ||
      ["mp4", "mov", "webm", "mkv", "avi", "m4v"].includes(ext)
    ) {
      return "video";
    }

    if (
      mime.startsWith("audio/") ||
      ["mp3", "wav", "ogg", "m4a", "flac", "aac"].includes(ext)
    ) {
      return "audio";
    }

    if (
      mime.includes("javascript") ||
      mime.includes("typescript") ||
      mime.includes("json") ||
      mime.includes("xml") ||
      mime.includes("x-python") ||
      [
        "js",
        "jsx",
        "ts",
        "tsx",
        "py",
        "java",
        "cpp",
        "c",
        "cs",
        "go",
        "rb",
        "php",
        "rs",
        "swift",
        "kt",
        "sql",
        "html",
        "css",
        "xml",
        "yml",
        "yaml",
        "json",
      ].includes(ext)
    ) {
      return "code";
    }

    if (
      mime.startsWith("text/") ||
      ["txt", "md", "rtf", "csv", "log"].includes(ext)
    ) {
      return "text";
    }

    return "other";
  }

  async function handleCreateAsset(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !user) return;

    // The category picker isn't a native control, so it can't rely on
    // `required` — validate it here alongside the other submit checks.
    if (!selectedCategory) {
      setCategoryError(true);
      showGlobalToast("error", "Select a category before publishing.");
      return;
    }

    const priceCents = price ? Math.round(parseFloat(price) * 100) : 0;
    if (priceCents > 0 && Object.keys(selectedLicenses).length === 0) {
      alert("Select at least one license before publishing a paid asset.");
      return;
    }

    // Catch an incomplete blueprint before the upload, not after — the asset
    // is already inserted by the time the blueprint call goes out.
    if (blueprintDraft) {
      const blueprintProblem = validateBlueprintDraft(blueprintDraft);
      if (blueprintProblem) {
        showGlobalToast("error", blueprintProblem);
        return;
      }
    }

    setLoading(true);

    try {
      // The asset belongs to the account's profile (assets_owner_id_fkey): one is made now if the account
      // has none, before any file is uploaded (lib/profileRules.ts).
      const profileReady = await ensureProfile(user);
      if (!profileReady.ok) throw new Error(`We couldn't set up your profile, so nothing was uploaded. ${profileReady.error}`);

      const resolvedLineage = await recomputeRemixLineageForSubmit();
      const finalOriginCreatorId = resolvedLineage?.originCreatorId || user.id;
      const finalOriginLicense =
        resolvedLineage?.originLicense || getOriginalAssetOriginLicense();
      const licensesForInsert = Object.values(getMarketplaceRemixSelection());

      logCreateAsset("submit.clicked", {
        userId: user?.id ?? null,
        title,
        contentType,
        lineage: lineageRef.current,
        resolvedLineage,
        remixMetadata: remixListingRef.current,
        selectedCategory,
        selectedSubcategory,
        finalOriginCreatorId,
        finalOriginLicense,
      });

      const fileExt = file.name.split(".").pop();
      const fileName = `${user.id}/${Date.now()}.${fileExt}`;

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from("assets")
        .upload(fileName, file);

      if (uploadError) throw uploadError;

      // Upload thumbnail for audio/video. For videos, default to first frame.
      let thumbnailPath = null;
      let selectedThumbnail: File | Blob | null = thumbnail;

      if (
        contentType === "video" &&
        !selectedThumbnail &&
        file.type.startsWith("video/")
      ) {
        selectedThumbnail = await createVideoThumbnailFromFile(file);
      }

      if (
        selectedThumbnail &&
        (contentType === "video" || contentType === "audio")
      ) {
        const thumbExt =
          selectedThumbnail instanceof File
            ? selectedThumbnail.name.split(".").pop() || "jpg"
            : "jpg";
        const thumbFileName = `${user.id}/thumbnails/${Date.now()}.${thumbExt}`;

        const { error: thumbError } = await supabase.storage
          .from("assets")
          .upload(thumbFileName, selectedThumbnail);

        if (!thumbError) {
          thumbnailPath = thumbFileName;
        }
      }

      const { data: assetRow, error: assetInsertError } = await supabase
        .from("assets")
        .insert({
          owner_id: user.id,
          title,
          description,
          content_type: contentType,
          category: selectedCategory,
          subcategory: selectedSubcategory,
          storage_path: fileName,
          thumbnail_path: thumbnailPath,
          price_cents: priceCents,
          ai_model: aiModel || null,
          tags: tags.length > 0 ? tags : null,
          is_public: false,
          moderation_status: "pending",
          // Lineage tags: if a remix was carried in via "List on Marketplace",
          // use its tags so the royalty link to the original creator is kept.
          // Otherwise this is a fresh original — the uploader is the origin.
          origin_creator_id: finalOriginCreatorId,
          origin_license: finalOriginLicense,
          is_remix: remixListingRef.current?.isRemix ?? false,
          remix_type: remixListingRef.current?.remixType || null,
          remix_data: remixListingRef.current?.remixData || null,
        })
        .select()
        .single();

      if (assetInsertError) throw assetInsertError;

      let persistedAssetRow = assetRow;

      if (
        assetRow.origin_creator_id !== finalOriginCreatorId ||
        (assetRow.origin_license || null) !== (finalOriginLicense || null)
      ) {
        const { data: correctedAssetRow, error: correctLineageError } =
          await supabase
            .from("assets")
            .update({
              origin_creator_id: finalOriginCreatorId,
              origin_license: finalOriginLicense,
            })
            .eq("id", assetRow.id)
            .select()
            .single();

        if (correctLineageError) {
          logCreateAsset("submit.lineage_correction_failed", {
            userId: user.id,
            assetId: assetRow.id,
            expectedOriginCreatorId: finalOriginCreatorId,
            expectedOriginLicense: finalOriginLicense,
            message: correctLineageError.message,
          });
        } else if (correctedAssetRow) {
          persistedAssetRow = correctedAssetRow;
          logCreateAsset("submit.lineage_corrected", {
            userId: user.id,
            assetId: correctedAssetRow.id,
            originCreatorId: correctedAssetRow.origin_creator_id,
            originLicense: correctedAssetRow.origin_license,
          });
        }
      }

      logCreateAsset("submit.inserted", {
        userId: user.id,
        assetId: persistedAssetRow.id,
        originCreatorId: persistedAssetRow.origin_creator_id,
        originLicense: persistedAssetRow.origin_license,
        isRemix: persistedAssetRow.is_remix,
        remixType: persistedAssetRow.remix_type,
        originalAssetId: persistedAssetRow.remix_data?.originalAssetId || null,
      });

      // Save selected licenses
      const licensesToInsert = licensesForInsert.map(
        (license) => ({
          asset_id: persistedAssetRow.id,
          license_type_id: license.license_type_id,
          price_override: license.price_override,
          is_available: license.is_available,
        }),
      );

      if (licensesToInsert.length > 0) {
        const { error: licenseError } = await supabase
          .from("asset_licenses")
          .insert(licensesToInsert);

        if (licenseError) console.error("License save error:", licenseError);
      }

      const originalAssetId =
        persistedAssetRow.remix_data?.originalAssetId ||
        remixListingRef.current?.remixData?.originalAssetId ||
        null;

      if (persistedAssetRow.is_remix && originalAssetId) {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        const remixRelationResponse = await fetch("/api/remix-relations", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(session?.access_token
              ? { Authorization: `Bearer ${session.access_token}` }
              : {}),
          },
          body: JSON.stringify({
            original_asset_id: originalAssetId,
            derived_asset_id: persistedAssetRow.id,
          }),
        });

        const remixRelationPayload = await remixRelationResponse
          .json()
          .catch(() => null);

        if (!remixRelationResponse.ok) {
          logCreateAsset("submit.remix_relation_failed", {
            userId: user.id,
            assetId: persistedAssetRow.id,
            originalAssetId,
            message:
              remixRelationPayload?.error ||
              `HTTP ${remixRelationResponse.status}`,
          });
        } else {
          logCreateAsset("submit.remix_relation_inserted", {
            userId: user.id,
            assetId: persistedAssetRow.id,
            originalAssetId,
          });
        }
      }

      const metadata: {
        asset_id: string;
        file_size: number;
        width: number | null;
        height: number | null;
        duration_seconds: number | null;
        word_count: number | null;
        language: string | null;
        programming_language: string | null;
      } = {
        asset_id: persistedAssetRow.id,
        file_size: file.size,
        width: null,
        height: null,
        duration_seconds: null,
        word_count: null,
        language: null,
        programming_language: null,
      };

      if (contentType === "image") {
        await new Promise<void>((resolve) => {
          const img = document.createElement("img");
          img.onload = () => {
            metadata.width = img.width;
            metadata.height = img.height;
            resolve();
          };
          img.src = URL.createObjectURL(file);
        });
      }

      if (
        contentType === "text" ||
        contentType === "prompt" ||
        contentType === "code"
      ) {
        const textContent = await file.text();
        metadata.word_count = textContent.split(/\s+/).length;
      }

      const { error: metaError } = await supabase
        .from("asset_metadata")
        .insert(metadata);

      if (metaError) throw metaError;

      // ── Blueprint (optional) ──
      // Saved after the asset exists, since it hangs off the asset id. A
      // failure here must not lose the upload, so it surfaces as a toast and
      // the creator can finish the blueprint from the asset's edit page.
      if (blueprintDraft) {
        try {
          const {
            data: { session: blueprintSession },
          } = await supabase.auth.getSession();

          const blueprintRes = await fetch("/api/blueprints", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(blueprintSession?.access_token
                ? { Authorization: `Bearer ${blueprintSession.access_token}` }
                : {}),
            },
            body: JSON.stringify({
              ...blueprintDraftToPayload(blueprintDraft),
              asset_id: assetRow.id,
            }),
          });

          if (!blueprintRes.ok) {
            const blueprintError = await blueprintRes.json().catch(() => ({}));
            showGlobalToast(
              "error",
              `Asset uploaded, but the blueprint failed to save: ${
                blueprintError.error || "unknown error"
              }`,
            );
          }
        } catch {
          showGlobalToast(
            "error",
            "Asset uploaded, but the blueprint failed to save. Add it from the asset page.",
          );
        }
      }

      await trackUpload(user.id);

      // ── AI Content Moderation (non-blocking) ──
      // Fire-and-forget with keepalive so the scan survives the redirect below.
      try {
        const { data: { session: modSession } } = await supabase.auth.getSession();
        fetch("/api/assets/moderate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(modSession?.access_token ? { Authorization: `Bearer ${modSession.access_token}` } : {}),
          },
          body: JSON.stringify({ asset_id: persistedAssetRow.id }),
          keepalive: true,
        }).catch(() => {});
      } catch {
        // Silent — moderation failure should not block upload
      }

      router.push("/creator/assets");
    } catch (err: any) {
      console.error(err);
      logCreateAsset("submit.failed", {
        userId: user?.id ?? null,
        message: err?.message || "Unknown create asset error",
        lineage: lineageRef.current,
        remixMetadata: remixListingRef.current,
      });
      alert("Error creating asset: " + err.message);
    }

    setLoading(false);
  }

  //
  async function analyzeFile(file: File, detectedType?: string, frame?: File | null) {
    setAnalyzing(true);
    setAiSuggestions(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("contentType", detectedType || contentType);
      // A video is read from its picture, not guessed from its file name.
      if (frame) formData.append("frame", frame);

      const res = await fetch("/api/ai/analyze-asset", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();

      if (data.error) {
        console.error("AI Error:", data.error);
        showGlobalToast("error", "The AI couldn't read this file. Fill in the details yourself, or choose the file again to retry.");
      } else {
        setAiSuggestions(data);
        setShowSuggestions(true);

        // Auto-submit if automation is ON
        if (automationEnabled) {
          setTimeout(() => {
            setTitle(data.title || "");
            setDescription(data.description || "");
            setContentType(data.contentType || contentType);
            setPrice(data.suggestedPrice?.toString() || "");
            setSelectedCategory(data.category || "");
            setSelectedSubcategory(data.subcategory || "");

            setTimeout(() => {
              document
                .querySelector("form")
                ?.dispatchEvent(
                  new Event("submit", { bubbles: true, cancelable: true }),
                );
            }, 1000);
          }, 500);
        }
      }
    } catch (error) {
      console.error("Analysis error:", error);
      showGlobalToast("error", "The AI couldn't read this file. Fill in the details yourself, or choose the file again to retry.");
    } finally {
      setAnalyzing(false);
    }
  }

  function applySuggestion(field: string) {
    if (!aiSuggestions) return;

    switch (field) {
      case "title":
        if (aiSuggestions.title) setTitle(aiSuggestions.title);
        break;
      case "description":
        if (aiSuggestions.description) setDescription(aiSuggestions.description);
        break;
      case "contentType":
        setContentType(aiSuggestions.contentType || contentType);
        break;
      case "price":
        setPrice(aiSuggestions.suggestedPrice?.toString() || "");
        break;
      case "category":
        setSelectedCategory(aiSuggestions.category || "");
        break;
      case "subcategory":
        setSelectedSubcategory(aiSuggestions.subcategory || "");
        break;
      case "tags":
        if (Array.isArray(aiSuggestions.tags)) {
          setTags(aiSuggestions.tags.slice(0, 8));
        }
        break;
      case "all":
        // Only what it suggested: a missing suggestion never empties a field already filled in.
        if (aiSuggestions.title) setTitle(aiSuggestions.title);
        if (aiSuggestions.description) setDescription(aiSuggestions.description);
        setContentType(aiSuggestions.contentType || contentType);
        if (aiSuggestions.suggestedPrice) setPrice(aiSuggestions.suggestedPrice.toString());
        if (aiSuggestions.category) {
          setSelectedCategory(aiSuggestions.category);
          setSelectedSubcategory(aiSuggestions.subcategory || "");
        }
        if (Array.isArray(aiSuggestions.tags)) {
          setTags(aiSuggestions.tags.slice(0, 8));
        }
        setShowSuggestions(false);
        break;
    }
  }
  //
  // AI Suggestions Content Component with Typing Effects
  function AISuggestionsContent({
    aiSuggestions,
    applySuggestion,
  }: {
    aiSuggestions: any;
    applySuggestion: (field: string) => void;
  }) {
    return (
      <div className="space-y-6">
        {/* Quality Score */}
        {aiSuggestions.qualityScore && (
          <div>
            <p className="text-xs text-gray-400 mb-2">Quality Score</p>
            <div className="flex items-center gap-3">
              <div className="flex-1 h-1.5 bg-white/10 rounded-full">
                <div
                  className="h-full bg-red-500 rounded-full transition-all duration-1000"
                  style={{ width: `${aiSuggestions.qualityScore * 10}%` }}
                />
              </div>
              <span className="text-sm">{aiSuggestions.qualityScore}/10</span>
            </div>
          </div>
        )}

        {/* Title */}
        {aiSuggestions.title && (
          <div>
            <p className="text-xs text-gray-400 mb-2">Suggested Title</p>
            <div className="bg-white/5 p-3 rounded">
              <p className="text-sm">{aiSuggestions.title}</p>
            </div>
            <button
              onClick={() => applySuggestion("title")}
              type="button"
              className="text-xs text-red-400 hover:text-red-300 mt-2"
            >
              Apply →
            </button>
          </div>
        )}

        {/* Description */}
        {aiSuggestions.description && (
          <div>
            <p className="text-xs text-gray-400 mb-2">Suggested Description</p>
            <div
              className="bg-white/5 p-3 rounded max-h-32 overflow-y-auto"
              data-lenis-prevent
            >
              <p className="text-xs text-gray-300">
                {aiSuggestions.description}
              </p>
            </div>
            <button
              onClick={() => applySuggestion("description")}
              type="button"
              className="text-xs text-red-400 hover:text-red-300 mt-2"
            >
              Apply →
            </button>
          </div>
        )}

        {/* Tags */}
        {aiSuggestions.tags && aiSuggestions.tags.length > 0 && (
          <div>
            <p className="text-xs text-gray-400 mb-2">Tags</p>
            <div className="flex flex-wrap gap-2">
              {aiSuggestions.tags.slice(0, 6).map((tag: string, i: number) => (
                <span key={i} className="px-2 py-1 bg-white/10 text-xs rounded">
                  {tag}
                </span>
              ))}
            </div>
            <button
              onClick={() => applySuggestion("tags")}
              type="button"
              className="text-xs text-red-400 hover:text-red-300 mt-2"
            >
              Apply →
            </button>
          </div>
        )}

        {/* Category & Subcategory */}
        {(aiSuggestions.category || aiSuggestions.subcategory) && (
          <div>
            <p className="text-xs text-gray-400 mb-2">Suggested Category</p>
            <div className="bg-white/5 p-3 rounded">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium capitalize">
                  {aiSuggestions.category}
                </span>
                {aiSuggestions.subcategory && (
                  <>
                    <span className="text-gray-500">→</span>
                    <span className="text-sm text-red-400">
                      {aiSuggestions.subcategory}
                    </span>
                  </>
                )}
              </div>
            </div>
            <button
              onClick={() => {
                applySuggestion("category");
                applySuggestion("subcategory");
              }}
              type="button"
              className="text-xs text-red-400 hover:text-red-300 mt-2"
            >
              Apply →
            </button>
          </div>
        )}

        {/* Recommendations */}
        {aiSuggestions.recommendations &&
          aiSuggestions.recommendations.length > 0 && (
            <div>
              <p className="text-xs text-gray-400 mb-2">Recommendations</p>
              <ul className="space-y-1">
                {aiSuggestions.recommendations
                  .slice(0, 4)
                  .map((rec: string, i: number) => (
                    <li key={i} className="text-xs text-gray-300 flex gap-2">
                      <span className="text-red-400">•</span>
                      <span>{rec}</span>
                    </li>
                  ))}
              </ul>
            </div>
          )}

        {/* Apply All */}
        <button
          onClick={() => applySuggestion("all")}
          type="button"
          className="w-full py-2 bg-red-600 hover:bg-red-500 text-sm rounded flex items-center justify-center gap-2"
        >
          <Check className="w-4 h-4" weight="bold" />
          Apply All
        </button>
      </div>
    );
  }
  //
  function mapContentType(contextType: string): string {
    const mapping: Record<string, string> = {
      "logo-branding": "image",
      illustration: "image",
      "photo-realistic": "image",
      "3d-render": "image",
      abstract: "image",
      audio: "audio",
      video: "video",
      other: "other",
    };
    return mapping[contextType] || contextType;
  }

  function extractPrice(pricingString?: string): number {
    if (!pricingString) return 0;
    const match = pricingString.match(/\$?(\d+)/);
    return match ? parseInt(match[1]) : 0;
  }
  //
  function toggleLicense(licenseTypeId: string) {
    const lockedToCommercial =
      normalizeLineagePayload(lineageRef.current)?.originLicense === "commercial";
    const clickedLicense = licenseTypes.find((license) => license.id === licenseTypeId);

    if (lockedToCommercial && normalizeLicenseSlug(clickedLicense?.slug) !== "commercial") {
      showGlobalToast("error", COMMERCIAL_DERIVATIVE_ERROR);
      return;
    }

    setSelectedLicenses((prev) => {
      const newState = { ...prev };
      if (newState[licenseTypeId]) {
        delete newState[licenseTypeId];
      } else {
        newState[licenseTypeId] = {
          license_type_id: licenseTypeId,
          price_override: null,
          is_available: true,
        };
      }
      return newState;
    });
  }

  function updateLicensePrice(licenseTypeId: string, priceOverride: string) {
    setSelectedLicenses((prev) => ({
      ...prev,
      [licenseTypeId]: {
        ...prev[licenseTypeId],
        price_override: priceOverride ? parseInt(priceOverride) * 100 : null,
      },
    }));
  }

  function getOriginalAssetOriginLicense() {
    const selectedLicenseIds = Object.keys(selectedLicenses);
    if (selectedLicenseIds.length === 0) return null;

    const selectedSlugs = selectedLicenseIds
      .map((licenseId) =>
        normalizeLicenseSlug(
          licenseTypes.find((license) => license.id === licenseId)?.slug,
        ),
      )
      .filter(Boolean);

    return selectedSlugs.includes("commercial") ? "commercial" : null;
  }

  function applyLineageLicenseDefaults(originLicense: string | null) {
    if (!originLicense) return;

    if (normalizeLicenseSlug(originLicense) === "commercial") {
      const commercialSelection = buildSingleLicenseSelection("commercial");
      if (commercialSelection) {
        setSelectedLicenses(commercialSelection);
      }
    }
  }

  // ADD THIS FUNCTION
  function loadDecisionLayerData() {
    const storedData = sessionStorage.getItem("decisionLayerData");
    if (!storedData) return;

    try {
      const data = JSON.parse(storedData);
      const {
        draftId,
        evaluation,
        context = {},
        uploadedFiles,
        lineage,
        remixMetadata,
      } = data;
      const normalizedLineage = normalizeLineagePayload(lineage);

      // Remember lineage tags (set when a remix is listed via "List on Marketplace").
      lineageRef.current = normalizedLineage;
      remixListingRef.current =
        remixMetadata && remixMetadata.isRemix
          ? {
              isRemix: true,
              remixType: remixMetadata.remixType || "ai_regenerate",
              remixData: remixMetadata.remixData || null,
            }
          : null;

      logCreateAsset("draft.loaded", {
        draftId: draftId || null,
        lineage: normalizedLineage,
        remixMetadata: remixMetadata || null,
      });

      applyLineageLicenseDefaults(normalizedLineage?.originLicense || null);

      // Pre-populate with evaluation data (initial suggestions from Decision Layer)
      setAiSuggestions({
        title: evaluation.title || "",
        description: evaluation.reason || "",
        contentType: mapContentType(context.contentType),
        suggestedPrice:
          evaluation.honestPricing?.low ||
          extractPrice(evaluation.pricingGuidance?.currentRange) ||
          extractPrice(evaluation.pricingGuidance?.range) ||
          0,
        qualityScore: 8,
        tags: [
          context.contentType,
          context.targetAudience,
          context.qualityLevel,
        ].filter(Boolean),
        recommendations: evaluation.suggestions || [],
      });
      // Auto-set category based on content type
      const ct = mapContentType(context.contentType);
      setContentType(ct);
      if (ct === "audio") setSelectedCategory("audio");
      else if (ct === "video") setSelectedCategory("video");
      else setSelectedCategory("visual");
      setPrice(
        (
          evaluation.honestPricing?.low ||
          extractPrice(evaluation.pricingGuidance?.currentRange) ||
          extractPrice(evaluation.pricingGuidance?.range) ||
          0
        ).toString(),
      );
      // Load the first uploaded image file
      if (uploadedFiles && uploadedFiles.length > 0) {
        const firstFile = uploadedFiles[0];
        const inMemoryDraft =
          (draftId &&
            typeof window !== "undefined" &&
            window.__kaizoraDecisionLayerDrafts?.[draftId]?.uploadedFiles?.[0]) ||
          null;
        const draftFileSource =
          inMemoryDraft?.url ||
          firstFile.url ||
          firstFile.base64 ||
          firstFile.signedUrl ||
          null;

        if (!draftFileSource) {
          throw new Error("Marketplace draft file reference is missing.");
        }

        fetch(draftFileSource)
          .then((res) => res.blob())
          .then((blob) => {
            const mimeMap: Record<string, string> = {
              mp3: "audio/mpeg",
              wav: "audio/wav",
              mp4: "video/mp4",
              png: "image/png",
              jpg: "image/jpeg",
              jpeg: "image/jpeg",
              webp: "image/webp",
            };
            const ext = firstFile.name.split(".").pop()?.toLowerCase() || "";
            const mime = mimeMap[ext] || firstFile.type || "application/octet-stream";
            const file = new File([blob], firstFile.name, { type: mime });
            setFile(file);

            logCreateAsset("draft.file_loaded", {
              draftId: draftId || null,
              fileName: firstFile.name,
              originalAssetId:
                remixMetadata?.remixData?.originalAssetId || null,
              lineage: lineage || null,
            });

            // ADD THIS: Trigger AI re-analysis for refined suggestions
            analyzeFile(file);
          })
          .catch((err) => {
            console.error("Error loading file:", err);
            logCreateAsset("draft.file_load_failed", {
              draftId: draftId || null,
              message: err instanceof Error ? err.message : "Unknown draft file error",
            });
          });
      } else {
        // If no file but have suggestions, just show them
        setShowSuggestions(true);
      }

      // Clear storage after loading
      sessionStorage.removeItem("decisionLayerData");
      if (
        draftId &&
        typeof window !== "undefined" &&
        window.__kaizoraDecisionLayerDrafts
      ) {
        delete window.__kaizoraDecisionLayerDrafts[draftId];
      }
    } catch (error) {
      console.error("Error loading decision layer data:", error);
      logCreateAsset("draft.load_failed", {
        message: error instanceof Error ? error.message : "Unknown draft load error",
      });
    }
  }

  //

  if (!user) {
    return (
      <div className="min-h-screen text-white flex items-center justify-center">
        <p className="text-gray-400 text-sm font-light">
          Checking authentication...
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen text-white">
      {/* Header */}
      <div className="border-b border-white/5 bg-black/80 backdrop-blur-sm sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-3 md:px-6 py-3 md:py-4 flex items-center justify-between">
          <div>
            <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Create Asset</h1>
            <p className="text-xs text-gray-500 mt-0.5">
              Upload and configure your digital asset
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => router.back()}
              className="px-4 py-2 text-xs text-gray-400 hover:text-white transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="create-asset-form"
              disabled={loading || !file}
              className="px-5 py-2 bg-red-600 hover:bg-red-500 text-xs font-medium transition-all disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 rounded-xl"
            >
              {loading && <SpinnerGap className="w-3 h-3 animate-spin" />}
              {loading ? "Creating..." : "Create Asset"}
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-3 md:px-6 pt-4 md:pt-6 pb-3 md:pb-6">
        <PayoutSetupBanner className="mb-4 md:mb-6" />

        <form id="create-asset-form" onSubmit={handleCreateAsset}>
          <div className="flex flex-col md:flex-row gap-0 items-start w-full">
            <div
              className={`transition-all duration-500 ease-in-out flex flex-col md:flex-row gap-4 md:gap-8 ${
                showSuggestions || analyzing
                  ? "w-full md:w-2/3 md:pr-8"
                  : "w-full"
              }`}
            >
              {/* Left: File Upload */}
              <div className="w-full md:w-64 shrink-0">
                <input
                  type="file"
                  accept="image/*,video/*,audio/*,.pdf,.txt,.md,.json,.js,.jsx,.ts,.tsx,.py,.css,.html,.xml,.yml,.yaml"
                  onChange={async (e) => {
                    const selectedFile = e.target.files?.[0] || null;
                    // Emptied, so choosing the same file again (to retry the analysis) is noticed.
                    e.target.value = "";
                    if (!selectedFile) {
                      setFile(null);
                      setThumbnail(null);
                      return;
                    }

                    try {
                      await validateImageFile(selectedFile);
                    } catch (error: any) {
                      const message =
                        error?.message ||
                        "That image does not meet upload requirements.";
                      showGlobalToast("error", message);
                      setFile(null);
                      setThumbnail(null);
                      e.target.value = "";
                      return;
                    }

                    setFile(selectedFile);

                    const detectedType =
                      detectContentTypeFromFile(selectedFile);
                    setContentType(detectedType);

                    let frame: File | null = null;
                    if (detectedType === "video") {
                      const generatedThumbBlob =
                        await createVideoThumbnailFromFile(selectedFile);

                      if (generatedThumbBlob) {
                        const baseName = selectedFile.name.replace(
                          /\.[^/.]+$/,
                          "",
                        );
                        frame = new File(
                          [generatedThumbBlob],
                          `${baseName}-thumb.jpg`,
                          {
                            type: "image/jpeg",
                          },
                        );
                        setThumbnail(frame);
                      } else {
                        setThumbnail(null);
                      }
                    } else {
                      setThumbnail(null);
                    }

                    await analyzeFile(selectedFile, detectedType, frame);

                    // If automation is ON, auto-publish the asset
                    if (automationEnabled) {
                      // Wait for AI analysis to complete
                      setTimeout(() => {
                        if (aiSuggestions) {
                          applySuggestion("all"); // Apply all AI suggestions

                          // Auto-submit form
                          setTimeout(() => {
                            const form = document.querySelector("form");
                            if (form) {
                              form.dispatchEvent(
                                new Event("submit", {
                                  bubbles: true,
                                  cancelable: true,
                                }),
                              );
                            }
                          }, 500);
                        }
                      }, 3000); // Wait 3 seconds for AI analysis
                    }
                  }}
                  className="hidden"
                  id="file-upload"
                />
                <label
                  htmlFor="file-upload"
                  className="block w-full min-h-[320px] p-4 bg-white/[0.02] border border-white/10 hover:border-white/20 transition-all cursor-pointer relative overflow-hidden rounded-xl"
                >
                  {file ? (
                    // File Preview
                    <div className="flex flex-col">
                      {/* Preview Area */}
                      <div className="flex min-h-[200px] items-center justify-center mb-4">
                        {file.type.startsWith("image/") ? (
                          <img
                            src={fileUrl ?? undefined}
                            alt="Preview"
                            className="max-w-full max-h-[420px] object-contain rounded"
                          />
                        ) : file.type.startsWith("video/") ? (
                          <video
                            src={fileUrl ?? undefined}
                            controls
                            playsInline
                            className="max-w-full max-h-[420px] rounded"
                          />
                        ) : file.type.startsWith("audio/") ? (
                          <div className="w-full">
                            <MusicNote className="w-16 h-16 text-red-400 mb-4 mx-auto" />
                            <audio
                              src={fileUrl ?? undefined}
                              controls
                              className="w-full"
                            />
                          </div>
                        ) : (
                          <div className="text-center">
                            {contentType === "code" ? (
                              <CodeIcon className="w-16 h-16 text-red-400 mb-2 mx-auto" />
                            ) : contentType === "text" ? (
                              <FileText className="w-16 h-16 text-red-400 mb-2 mx-auto" />
                            ) : (
                              <FileIcon className="w-16 h-16 text-red-400 mb-2 mx-auto" />
                            )}
                          </div>
                        )}
                      </div>

                      {/* File Info */}
                      <div className="bg-black/60 backdrop-blur-sm p-3 rounded space-y-1">
                        <p className="text-xs text-white font-medium truncate" title={file.name}>
                          {file.name}
                        </p>
                        <p className="text-xs text-gray-400">
                          {formatBytes(file.size)}
                        </p>
                      </div>
                    </div>
                  ) : (
                    // Default Upload UI
                    <div className="flex min-h-[288px] flex-col items-center justify-center text-center py-12">
                      <Upload className="w-8 h-8 text-gray-500 mb-3" />
                      <p className="text-xs font-medium text-gray-400 mb-1">
                        Drop file or click
                      </p>
                      <p className="text-[11px] text-gray-400">
                        AI analyzes automatically
                      </p>
                    </div>
                  )}
                </label>

                {(contentType === "video" || contentType === "audio") && (
                  <div className="mt-3">
                    <label className="block text-[11px] font-medium text-gray-500 mb-1.5 uppercase tracking-wider">
                      Thumbnail (Optional)
                    </label>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const nextThumbnail = e.target.files?.[0] || null;
                        if (!nextThumbnail) {
                          setThumbnail(null);
                          return;
                        }

                        try {
                          await validateImageFile(nextThumbnail);
                          setThumbnail(nextThumbnail);
                        } catch (error: any) {
                          showGlobalToast(
                            "error",
                            error?.message ||
                              "That thumbnail does not meet upload requirements.",
                          );
                          setThumbnail(null);
                          e.target.value = "";
                        }
                      }}
                      className="hidden"
                      id="thumbnail-upload"
                    />
                    <label
                      htmlFor="thumbnail-upload"
                      className="block w-full p-4 bg-white/5 border border-dashed border-white/20 hover:border-white/20 transition-all cursor-pointer rounded-xl"
                    >
                      {thumbnail ? (
                        <div className="flex items-center gap-3">
                          <img
                            src={thumbnailUrl ?? undefined}
                            alt="Thumbnail"
                            className="w-16 h-16 shrink-0 object-cover rounded"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs text-white truncate" title={thumbnail.name}>
                              {thumbnail.name}
                            </p>
                            <p className="text-xs text-gray-500">
                              {formatBytes(thumbnail.size)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              setThumbnail(null);
                            }}
                            className="shrink-0 text-xs text-red-400 hover:text-red-300"
                          >
                            Remove
                          </button>
                        </div>
                      ) : (
                        <div className="text-center">
                          <ImageIcon className="w-6 h-6 text-gray-400 mx-auto mb-2" />
                          <p className="text-xs text-gray-500">
                            Add cover image for your {contentType}
                          </p>
                          {contentType === "video" && (
                            <p className="text-[11px] text-gray-400 mt-1">
                              First video frame is used automatically if left
                              empty
                            </p>
                          )}
                        </div>
                      )}
                    </label>
                  </div>
                )}
              </div>
              {/* Middle: Form Fields */}
              <div className="flex-1 space-y-3">
                {/* Title & Description Row */}
                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-gray-500 mb-1.5 uppercase tracking-wider">
                      Title
                    </label>
                    <input
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full px-3 py-2 bg-white/[0.03] border border-white/10 focus:border-white/20 outline-none text-sm transition-all rounded-lg"
                      placeholder="Asset name"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-gray-500 mb-1.5 uppercase tracking-wider">
                      Description
                    </label>
                    <textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full px-3 py-2 bg-white/[0.03] border border-white/10 focus:border-white/20 outline-none text-sm min-h-[80px] resize-none transition-all rounded-lg"
                      placeholder="Describe your asset..."
                    />
                  </div>
                </div>

                {/* 4-Column Grid for dropdowns */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 md:gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-gray-500 mb-1.5 uppercase tracking-wider">
                      Type
                    </label>
                    <select
                      value={contentType}
                      onChange={(e) => setContentType(e.target.value)}
                      className="w-full px-3 py-2 bg-white/[0.03] border border-white/10 focus:border-white/20 outline-none text-sm appearance-none cursor-pointer transition-all rounded-lg"
                    >
                      {contentTypes.map((type) => (
                        <option
                          key={type.value}
                          value={type.value}
                          className="bg-black"
                        >
                          {type.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-gray-500 mb-1.5 uppercase tracking-wider">
                      Price
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-xs">
                        $
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={price}
                        onChange={(e) => setPrice(e.target.value)}
                        className="w-full pl-7 pr-3 py-2 bg-white/[0.03] border border-white/10 focus:border-white/20 outline-none text-sm transition-all rounded-lg"
                        placeholder="0.00"
                      />
                    </div>
                  </div>
                  {/* Marketplace category — searchable across categories
                      and subcategories (see lib/marketplaceCategories). */}
                  <div className="col-span-2">
                    <label className="block text-[11px] font-medium text-gray-500 mb-1.5 uppercase tracking-wider">
                      Category
                    </label>
                    <CategoryPicker
                      category={selectedCategory}
                      subcategory={selectedSubcategory}
                      invalid={categoryError}
                      onChange={({ category, subcategory }) => {
                        setSelectedCategory(category);
                        setSelectedSubcategory(subcategory);
                        setCategoryError(false);
                        const ct = contentTypeForCategory(category);
                        if (ct) setContentType(ct);
                      }}
                    />
                    {categoryError && (
                      <p className="mt-1 text-[11px] text-red-400">
                        Pick a category before publishing.
                      </p>
                    )}
                  </div>
                </div>

                {/* AI Model */}
                <div>
                  <label className="block text-[11px] font-medium text-gray-500 mb-1.5 uppercase tracking-wider">
                    AI Model
                  </label>
                  <input
                    type="text"
                    value={aiModel}
                    onChange={(e) => setAiModel(e.target.value)}
                    placeholder="e.g. Midjourney v6.1, DALL-E 3, Suno v4"
                    className="w-full px-3 py-2 bg-white/[0.03] border border-white/10 focus:border-white/20 outline-none text-sm transition-all rounded-lg"
                  />
                </div>

                {/* Tags */}
                <div>
                  <label className="block text-[11px] font-medium text-gray-500 mb-1.5 uppercase tracking-wider">
                    Tags
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5 px-2 py-1.5 bg-[#121214] border border-white/10 focus-within:border-white/20 transition-all min-h-[38px] rounded-2xl">
                    {tags.map((tag) => (
                      <span
                        key={tag}
                        className="flex items-center gap-1 px-2 py-0.5 bg-red-500/10 border border-red-500/20 text-[11px] text-red-200 rounded"
                      >
                        {tag}
                        <button
                          type="button"
                          onClick={() =>
                            setTags((prev) => prev.filter((t) => t !== tag))
                          }
                          className="text-red-300/70 hover:text-white"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    <input
                      type="text"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (
                          (e.key === "Enter" || e.key === ",") &&
                          tagInput.trim()
                        ) {
                          e.preventDefault();
                          const t = tagInput.trim().replace(/,$/, "");
                          if (t && !tags.includes(t) && tags.length < 8) {
                            setTags((prev) => [...prev, t]);
                          }
                          setTagInput("");
                        } else if (
                          e.key === "Backspace" &&
                          !tagInput &&
                          tags.length > 0
                        ) {
                          setTags((prev) => prev.slice(0, -1));
                        }
                      }}
                      placeholder={
                        tags.length === 0
                          ? "Add tags (press Enter or comma)"
                          : tags.length >= 8
                            ? "Max 8 tags"
                            : "Add another…"
                      }
                      disabled={tags.length >= 8}
                      className="flex-1 min-w-[120px] bg-transparent outline-none text-sm text-white placeholder-gray-600"
                    />
                  </div>
                </div>

                {/* License Selection */}
                <div>
                  <label className="block text-[11px] font-medium text-gray-500 mb-2 uppercase tracking-wider">
                    Available Licenses
                  </label>

                  {loadingLicenses ? (
                    <div className="text-xs text-gray-500">
                      Loading licenses...
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {normalizeLineagePayload(lineageRef.current)?.originLicense ===
                        "commercial" && (
                        <p className="rounded border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                          This remix inherits a Commercial downstream royalty
                          obligation and can only be published with a Commercial
                          license.
                        </p>
                      )}
                      {licenseTypes.map((license) => {
                        const isSelected = !!selectedLicenses[license.id];
                        const commercialLocked =
                          normalizeLineagePayload(lineageRef.current)?.originLicense ===
                          "commercial";
                        const isDisabled =
                          commercialLocked &&
                          normalizeLicenseSlug(license.slug) !== "commercial";
                        const basePrice = price ? parseFloat(price) : 0;
                        const calculatedPrice =
                          basePrice * parseFloat(license.price_multiplier);
                        const customPrice = selectedLicenses[license.id]
                          ?.price_override
                          ? selectedLicenses[license.id].price_override / 100
                          : null;

                        return (
                          <div
                            key={license.id}
                            onClick={() => {
                              if (!isDisabled) toggleLicense(license.id);
                            }}
                            className={`p-3 border transition-all ${
                              isDisabled
                                ? "bg-white/[0.02] border-white/5 opacity-45 cursor-not-allowed"
                                : "cursor-pointer"
                            } ${
                              isSelected
                                ? "bg-[#121214] border-white/[0.08]"
                                : "bg-white/[0.02] border-white/5 hover:border-white/10"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 flex-1">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => {}}
                                  disabled={isDisabled}
                                  className="w-3.5 h-3.5 accent-red-500 cursor-pointer disabled:cursor-not-allowed"
                                />
                                <span className="text-xs font-medium">
                                  {license.name}
                                </span>
                                <span className="text-[11px] text-gray-400">
                                  ×{license.price_multiplier}
                                </span>
                                {isDisabled && (
                                  <span className="text-[11px] uppercase tracking-wider text-amber-300">
                                    Disabled
                                  </span>
                                )}
                                {isSelected && (
                                  <span className="text-xs text-red-400 ml-auto">
                                    $
                                    {customPrice?.toFixed(2) ||
                                      calculatedPrice.toFixed(2)}
                                  </span>
                                )}
                              </div>
                            </div>
                            {isSelected && (
                              <div className="mt-2 pt-2 border-t border-white/5 flex items-center gap-2">
                                <span className="text-[11px] text-gray-500">
                                  Custom:
                                </span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  placeholder={calculatedPrice.toFixed(2)}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) =>
                                    updateLicensePrice(
                                      license.id,
                                      e.target.value,
                                    )
                                  }
                                  className="w-20 px-2 py-1 bg-white/5 border border-white/10 text-[11px] text-right rounded-lg"
                                />
                                <div className="flex gap-1 ml-auto">
                                  {(() => {
                                    const rule = getLicenseRule(license.slug);
                                    if (!rule) return null;
                                    return (
                                      <>
                                        {rule.canRemix && (
                                          <span className="px-1.5 py-0.5 bg-blue-500/10 text-blue-400 text-[11px]">
                                            Remix
                                          </span>
                                        )}
                                        {rule.canResell && (
                                          <span className="px-1.5 py-0.5 bg-purple-500/10 text-purple-400 text-[11px]">
                                            Resell
                                          </span>
                                        )}
                                      </>
                                    );
                                  })()}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {price &&
                    parseFloat(price) > 0 &&
                    Object.keys(selectedLicenses).length === 0 &&
                    !loadingLicenses && (
                      <p className="text-xs text-red-400 mt-2">
                        Select at least one license before publishing a paid asset.
                      </p>
                    )}
                </div>

                {/* Blueprint */}
                {user && (
                  <div className="mt-6">
                    <BlueprintEditor
                      value={blueprintDraft}
                      onChange={setBlueprintDraft}
                      userId={user.id}
                      disabled={loading}
                    />
                  </div>
                )}
              </div>
            </div>
            {/* Right: AI Suggestions */}
            {(showSuggestions || analyzing) && (
              // Sticky beside the form on wide screens, and scrolls on its own: the suggestions run longer than
              // the screen, and with no scroll of its own the end (tags, category, recommendations) could never be
              // reached ("Can't scroll down", 2026-11-29). On phones it is under the form, at full length.
              <div className="w-full md:w-1/3 border-t md:border-t-0 md:border-l border-white/5 pt-4 md:pt-0 md:pl-8 md:pr-1 md:pb-6 md:sticky md:top-29 md:max-h-[calc(100dvh-13.75rem)] lg:max-h-[calc(100dvh-10.25rem)] md:overflow-y-auto md:overscroll-contain">
                <div className="flex flex-col">
                  {/* Header */}
                  <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/5">
                    <div className="flex items-center gap-2">
                      <MagicWand className="w-4 h-4 text-red-400" />
                      <h3 className="text-xs font-medium uppercase tracking-wider text-gray-400">
                        AI Analysis
                      </h3>
                    </div>
                    <button
                      onClick={() => setShowSuggestions(false)}
                      className="text-gray-500 hover:text-white transition-colors cursor-pointer"
                      type="button"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {analyzing ? (
                    <div className="flex-1 flex flex-col items-center justify-center py-12">
                      <SpinnerGap className="w-6 h-6 text-red-400 mb-3 animate-spin" />
                      <p className="text-xs text-gray-500">Analyzing...</p>
                    </div>
                  ) : aiSuggestions ? (
                    // Called, not rendered as a component: it is made inside this page, so as a component
                    // every key typed in the form threw the panel away and drew it again.
                    AISuggestionsContent({ aiSuggestions, applySuggestion })
                  ) : null}
                </div>
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
