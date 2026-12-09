"use client";

// The work: finished campaign videos clients agreed to show, and KAIZORA's own example ads (public/remix/showcase),
// labeled as examples. Vertical cards that play while on screen.

import { useState } from "react";
import { AD_FORMATS, AD_FORMAT_RECIPES } from "@/lib/remix/adFormatRules";
import { AD_EXAMPLES } from "@/lib/remix/adShowcaseRules";
import type { PublicShowcase } from "@/lib/enterprise/showcaseRules";
import LoopVideo from "./LoopVideo";

type Tab = "campaigns" | "examples";

function Card({ src, poster, title, chips }: { src: string; poster?: string | null; title: string; chips: string[] }) {
  return (
    <figure className="group relative overflow-hidden rounded-2xl border border-white/[0.06] bg-black">
      <LoopVideo src={src} poster={poster} label={title} className="aspect-[9/16]" />
      <figcaption className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent p-3 pt-10">
        <p className="text-[13px] font-medium leading-snug text-white">{title}</p>
        <p className="mt-1 flex flex-wrap gap-1">
          {chips.map((chip) => (
            <span key={chip} className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-gray-200 backdrop-blur">
              {chip}
            </span>
          ))}
        </p>
      </figcaption>
    </figure>
  );
}

export default function WorkGallery({ videos }: { videos: PublicShowcase["videos"] }) {
  const hasCampaigns = videos.length > 0;
  const [tab, setTab] = useState<Tab>("campaigns");
  const showing: Tab = hasCampaigns ? tab : "examples";
  return (
    <section aria-labelledby="work" className="px-3 md:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.25em] text-rose-300">The work</p>
            <h2 id="work" className="mt-2 text-2xl font-semibold md:text-4xl">
              {hasCampaigns ? "Finished campaigns, ready to post" : "Ads made on KAIZORA"}
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-gray-400">
              {showing === "campaigns"
                ? "Pieces delivered through KAIZORA campaigns, shown with each client's OK."
                : "Example ads made in the Remix Studio, one for each ad type the agents know how to direct."}
            </p>
          </div>
          {hasCampaigns && (
            <div className="flex gap-1 rounded-full border border-white/10 p-1" role="tablist" aria-label="Show">
              {(
                [
                  ["campaigns", "Finished campaigns"],
                  ["examples", "Example ads"],
                ] as Array<[Tab, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={`rounded-full px-3 py-1.5 text-xs transition-colors ${tab === key ? "bg-white text-black" : "text-gray-300 hover:text-white"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {showing === "campaigns"
            ? videos.map((video) => (
                <Card key={video.id} src={video.video_url} poster={video.poster_url} title={video.title} chips={[video.client, video.platform].filter((x): x is string => Boolean(x))} />
              ))
            : AD_FORMATS.map((format) => (
                <Card
                  key={format}
                  src={AD_EXAMPLES[format].video}
                  poster={AD_EXAMPLES[format].poster}
                  title={AD_FORMAT_RECIPES[format].summary}
                  chips={[AD_FORMAT_RECIPES[format].label, "Example"]}
                />
              ))}
        </div>
      </div>
    </section>
  );
}
