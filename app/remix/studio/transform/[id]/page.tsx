"use client";

import type { LooseRow } from "@/app/remix/legacyTypes";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import {
  ArrowLeft,
  RotateCw,
  FlipHorizontal,
  FlipVertical,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { showGlobalToast } from "@/lib/globalToast";
import { authJsonHeaders } from "@/lib/remix/clientAuth";
import { normalizeRotation, transformOutputSize } from "@/lib/remix/transformGeometry";

export default function TransformStudio() {
  const router = useRouter();
  const params = useParams();
  const assetId = params?.id as string;

  const [loading, setLoading] = useState(true);
  const [asset, setAsset] = useState<LooseRow>(null);
  const [saving, setSaving] = useState(false);

  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [scale, setScale] = useState(100);

  useEffect(() => {
    async function loadAsset() {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        router.push("/login?redirectTo=/remix");
        return;
      }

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
      setLoading(false);
    }

    if (assetId) {
      loadAsset();
    }
  }, [assetId, router]);

  function storageUrl(path?: string | null) {
    if (!path) return null;
    return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/assets/${path}`;
  }

  // Renders rotate / flip / size into a real PNG, stores it via the server
  // (rights re-checked there), then hands the stored result to the review page.
  const handleSave = async () => {
    if (saving) return;
    const sourceUrl = storageUrl(asset?.storage_path);
    if (asset?.content_type !== "image" || !sourceUrl) {
      showGlobalToast("error", "Transform supports images only.");
      return;
    }

    setSaving(true);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new window.Image();
        el.crossOrigin = "anonymous"; // keeps the canvas exportable
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Could not load the image."));
        el.src = sourceUrl;
      });

      const size = transformOutputSize(img.naturalWidth, img.naturalHeight, rotation, scale);
      const canvas = document.createElement("canvas");
      canvas.width = size.canvasWidth;
      canvas.height = size.canvasHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Your browser could not render the image.");

      // Same order as the preview: flip, then rotate, around the centre.
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((normalizeRotation(rotation) * Math.PI) / 180);
      ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
      ctx.drawImage(img, -size.drawWidth / 2, -size.drawHeight / 2, size.drawWidth, size.drawHeight);

      const res = await fetch("/api/remix/transform", {
        method: "POST",
        headers: await authJsonHeaders(),
        body: JSON.stringify({
          sourceAssetId: assetId,
          image: canvas.toDataURL("image/png"),
        }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result?.success) {
        throw new Error(result?.error || "Could not save the transform.");
      }

      sessionStorage.setItem(
        `remix_${assetId}`,
        JSON.stringify({
          mode: "transform",
          aiMode: "transform",
          modeLabel: "Transform",
          modelLabel: "Manual edit",
          generatedUrl: result.url,
          rotation: normalizeRotation(rotation),
          flipH,
          flipV,
          scale,
        }),
      );
      router.push(`/remix/review/${assetId}`);
    } catch (error) {
      showGlobalToast(
        "error",
        error instanceof Error ? error.message : "Could not save the transform.",
      );
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen text-white">
        <div className="border-b border-white/10">
          <div className="max-w-[1800px] mx-auto px-3 md:px-6 py-3">
            <Skeleton className="h-4 w-32 bg-white/10" />
          </div>
        </div>
        <div className="flex flex-col md:flex-row h-auto md:h-[calc(100vh-80px)]">
          <Skeleton className="w-full h-[40vh] md:flex-1 bg-white/5" />
          <Skeleton className="w-full h-48 md:w-48 md:h-auto bg-white/5 border-t md:border-t-0 md:border-l border-white/10" />
        </div>
      </div>
    );
  }

  if (!asset) {
    return (
      <div className="min-h-screen text-white flex items-center justify-center">
        <p className="text-xs font-light text-gray-400">Asset not found</p>
      </div>
    );
  }

  const imageUrl = storageUrl(asset.storage_path);
  const canvasTransform = `
    rotate(${rotation}deg) 
    scaleX(${flipH ? -1 : 1}) 
    scaleY(${flipV ? -1 : 1})
    scale(${scale / 100})
  `;

  return (
    <div className="min-h-screen text-white flex flex-col">
      {/* Compact Header */}
      <div className="border-b border-white/10 flex-shrink-0">
        <div className="max-w-[1800px] mx-auto px-3 md:px-6 py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <button
                onClick={() => router.push(`/remix/select-mode/${assetId}`)}
                className="text-gray-400 hover:text-white transition-colors text-xs font-light"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">
                  {asset.title || "Untitled"}
                </h1>
                <p className="text-[11px] text-gray-400 uppercase tracking-wider">
                  Transform
                </p>
              </div>
            </div>
            <button
              onClick={handleSave}
              disabled={saving || asset.content_type !== "image"}
              title={asset.content_type !== "image" ? "Transform supports images only" : undefined}
              className="px-4 py-1.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-light transition-colors disabled:opacity-50 rounded-xl"
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </div>

    {/* Main Content */}
<div className="flex flex-col md:flex-row flex-1 overflow-hidden">
  {/* Canvas */}
  <div className="w-full h-[40vh] md:h-auto md:w-[60%] bg-black p-3 flex items-center justify-center overflow-hidden">
          <div className="relative w-full h-full flex items-center justify-center">
            {!imageUrl ? (
              <div className="text-6xl">📦</div>
            ) : asset.content_type === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element -- short-lived signed storage links, not optimisable by next/image
              <img
                src={imageUrl}
                alt={asset.title}
                style={{
                  transform: canvasTransform,
                  transition: "transform 0.3s ease",
                  maxWidth: "38%",
                  maxHeight: "38%",
                }}
                className="object-contain"
              />
            ) : asset.content_type === "video" ? (
              <video
                src={imageUrl}
                className="object-contain"
                style={{ maxWidth: "38%", maxHeight: "38%" }}
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
              />
            ) : asset.content_type === "audio" ? (
              <div
                className="flex flex-col items-center justify-center gap-4"
                style={{ width: "38%" }}
              >
                <div className="text-5xl">🎧</div>
                <p className="text-gray-400 text-xs font-light">
                  {asset.title || "Audio"}
                </p>
                <div className="flex items-end gap-0.5 h-8">
                  {[
                    3, 6, 4, 8, 5, 7, 3, 6, 4, 5, 8, 4, 6, 3, 7, 5, 8, 4, 6, 3,
                  ].map((h, i) => (
                    <div
                      key={i}
                      className="w-0.5 bg-red-500/60 rounded-full animate-pulse"
                      style={{
                        height: `${h * 3}px`,
                        animationDelay: `${i * 0.1}s`,
                      }}
                    />
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-6xl">📦</div>
            )}
          </div>
        </div>

      {/* Super Compact Sidebar */}
<div className="w-full md:w-[40%] border-t md:border-t-0 md:border-l border-white/10 bg-white/5 overflow-y-auto flex-shrink-0" data-lenis-prevent>
          <div className="p-3 space-y-2">
            {/* Transform Grid */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => setRotation((prev) => (prev + 90) % 360)}
                className="p-2 bg-white/5 border border-white/10 hover:bg-white/10 hover:border-white/20 transition-all flex flex-col items-center gap-1 rounded-xl"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span className="text-[11px] uppercase tracking-wider text-gray-500">
                  Rotate
                </span>
              </button>

              <button
                onClick={() => setFlipH(!flipH)}
                className="p-2 bg-white/5 border border-white/10 hover:bg-white/10 hover:border-white/20 transition-all flex flex-col items-center gap-1 rounded-xl"
              >
                <FlipHorizontal className="w-3.5 h-3.5" />
                <span className="text-[11px] uppercase tracking-wider text-gray-500">
                  Flip H
                </span>
              </button>

              <button
                onClick={() => setFlipV(!flipV)}
                className="p-2 bg-white/5 border border-white/10 hover:bg-white/10 hover:border-white/20 transition-all flex flex-col items-center gap-1 rounded-xl"
              >
                <FlipVertical className="w-3.5 h-3.5" />
                <span className="text-[11px] uppercase tracking-wider text-gray-500">
                  Flip V
                </span>
              </button>

              <button
                onClick={() => {
                  setRotation(0);
                  setFlipH(false);
                  setFlipV(false);
                  setScale(100);
                }}
                className="p-2 bg-white/5 border border-white/10 hover:bg-white/10 hover:border-white/20 transition-all flex flex-col items-center gap-1 rounded-xl"
              >
                <span className="text-xs">↻</span>
                <span className="text-[11px] uppercase tracking-wider text-gray-500">
                  Reset
                </span>
              </button>
            </div>

            {/* Zoom */}
            <div className="pt-2 border-t border-white/10">
              <div className="text-[11px] uppercase tracking-wider text-gray-400 mb-1.5 text-center">
                Output size {scale}%
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => setScale((prev) => Math.max(prev - 10, 50))}
                  disabled={scale <= 50}
                  className="p-1.5 bg-white/5 border border-white/10 hover:bg-white/10 hover:border-white/20 transition-all disabled:opacity-30 flex items-center justify-center gap-1 rounded-xl"
                >
                  <ZoomOut className="w-3 h-3" />
                  <span className="text-[11px]">Out</span>
                </button>
                <button
                  onClick={() => setScale((prev) => Math.min(prev + 10, 200))}
                  disabled={scale >= 200}
                  className="p-1.5 bg-white/5 border border-white/10 hover:bg-white/10 hover:border-white/20 transition-all disabled:opacity-30 flex items-center justify-center gap-1 rounded-xl"
                >
                  <ZoomIn className="w-3 h-3" />
                  <span className="text-[11px]">In</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
