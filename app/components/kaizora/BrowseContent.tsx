"use client";

import { motion } from "framer-motion";
import { useRouter } from "next/navigation";
import { Play } from "lucide-react";
import { Image } from "./Image";
import { CATEGORIES, type BrowseItem } from "./useLandingContent";

export default function BrowseContent({
  items,
  activeCategory,
  onCategoryChange,
  loading,
}: {
  items: BrowseItem[];
  activeCategory: string;
  onCategoryChange: (category: string) => void;
  loading: boolean;
}) {
  const router = useRouter();

  return (
    <section id="browse" className="relative py-24 px-6">
      <div className="mx-auto max-w-[1200px]">
        <div className="flex flex-col items-center text-center mb-10">
          <motion.h2
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="font-display font-bold text-4xl sm:text-5xl tracking-[-0.03em] text-white"
          >
            Browse <span className="text-[#ff3344]">AI Content</span>
          </motion.h2>
          <p className="mt-4 text-[#a0a0a0]">Live public content from Marketplace Commerce OS</p>
        </div>

        <div className="flex flex-wrap justify-center gap-3 mb-10">
          {CATEGORIES.map((f) => (
            <button
              key={f}
              onClick={() => onCategoryChange(f)}
              className={`px-5 py-2 rounded-full text-sm font-medium border transition ${
                activeCategory === f
                  ? "border-[#ff3344] text-[#ff3344] bg-[#ff3344]/5"
                  : "border-[#202024] text-zinc-400 hover:text-white hover:border-white/30"
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        {loading && items.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="rounded-xl border border-[#202024] bg-[#121215] overflow-hidden animate-pulse"
              >
                <div className="aspect-[4/3] bg-white/5" />
                <div className="p-4 space-y-3">
                  <div className="h-4 w-3/4 rounded bg-white/5" />
                  <div className="h-3 w-1/3 rounded bg-white/5" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="text-center text-[#a0a0a0]">
            No content in this category yet — check back soon.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {items.map((it) => (
              <button
                key={it.id}
                onClick={() => router.push("/marketplace")}
                className="group text-left rounded-xl border border-[#202024] bg-[#121215] overflow-hidden hover:border-[#ff3344]/40 transition"
              >
                <div className="relative aspect-[4/3]">
                  <Image
                    src={it.image ?? undefined}
                    alt={it.title}
                    fittingType="fill"
                    className="w-full h-full"
                  />
                  {it.mediaKind === "video" && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="w-12 h-12 rounded-full bg-black/60 backdrop-blur flex items-center justify-center border border-white/20">
                        <Play className="w-5 h-5 text-white ml-0.5" fill="white" />
                      </div>
                    </div>
                  )}
                  <div className="absolute top-3 left-3 flex gap-2">
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#331118] text-[#ff3344] font-medium">
                      {it.mediaKind}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#331118] text-[#ff3344] font-medium">
                      {it.model}
                    </span>
                  </div>
                </div>
                <div className="p-4">
                  <h3 className="font-bold text-white text-base leading-snug line-clamp-2 mb-3 min-h-[2.6rem]">
                    {it.title}
                  </h3>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#ff3344] text-sm">{it.price}</span>
                    <span className="text-[#666] text-xs">by {it.author}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
