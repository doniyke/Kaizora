"use client";

// The Enterprise page's proof, from the superadmin's showcase (lib/enterprise/showcaseRules.ts): only clients who
// agreed to be shown, numbers with their source, stories the client agreed to. A section with nothing is hidden.

import { useEffect, useState } from "react";
import { Quote } from "lucide-react";
import type { PublicShowcase } from "@/lib/enterprise/showcaseRules";
import LoopVideo from "./LoopVideo";

const EMPTY: PublicShowcase = { clients: [], stories: [], metrics: [], videos: [] };

export function useShowcase(): PublicShowcase {
  const [data, setData] = useState<PublicShowcase>(EMPTY);
  useEffect(() => {
    let active = true;
    fetch("/api/enterprise/showcase")
      .then((res) => (res.ok ? res.json() : EMPTY))
      .then((body: PublicShowcase) => active && setData({ ...EMPTY, ...body }))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return data;
}

/** The clients' logos, drifting by. Names in type where there's no logo. */
export function ClientLogos({ clients }: { clients: PublicShowcase["clients"] }) {
  if (clients.length === 0) return null;
  const row = clients.map((client) => (
    <li key={client.id} className="flex h-10 shrink-0 items-center px-6 md:px-10">
      {client.logo_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={client.logo_url} alt={client.name} className="max-h-8 max-w-[140px] object-contain opacity-70 grayscale transition hover:opacity-100 hover:grayscale-0" />
      ) : (
        <span className="whitespace-nowrap text-lg font-semibold tracking-tight text-gray-400">{client.name}</span>
      )}
    </li>
  ));
  const moving = clients.length >= 5;
  return (
    <section aria-label="Clients" className="border-y border-white/[0.06] py-8">
      <p className="text-center text-[11px] uppercase tracking-[0.25em] text-gray-500">Brands and agencies running on KAIZORA</p>
      <div className="relative mt-5 overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_12%,black_88%,transparent)]">
        <ul className={`flex w-max ${moving ? "kz-marquee" : "mx-auto"}`}>
          {row}
          {moving && <span className="contents" aria-hidden>{row}</span>}
        </ul>
      </div>
    </section>
  );
}

/** Up to six numbers, each with where it comes from. */
export function KeyNumbers({ metrics }: { metrics: PublicShowcase["metrics"] }) {
  if (metrics.length === 0) return null;
  return (
    <section aria-label="Results" className="px-3 md:px-6">
      <dl className={`mx-auto grid max-w-6xl gap-px overflow-hidden rounded-3xl border border-white/[0.06] bg-white/[0.06] ${metrics.length >= 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
        {metrics.map((metric) => (
          <div key={metric.id} className="bg-[#0d0d0f] p-6 md:p-8">
            <dt className="sr-only">{metric.label}</dt>
            <dd className="text-4xl font-semibold tracking-tight text-white md:text-5xl">{metric.value}</dd>
            <dd className="mt-2 text-sm text-gray-300">{metric.label}</dd>
            <dd className="mt-3 text-[11px] text-gray-500">{metric.source}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** What clients did with KAIZORA: the headline result first, then the story, the quote and the video. */
export function Stories({ stories }: { stories: PublicShowcase["stories"] }) {
  if (stories.length === 0) return null;
  return (
    <section aria-labelledby="stories" className="px-3 md:px-6">
      <div className="mx-auto max-w-6xl">
        <p className="text-xs uppercase tracking-[0.25em] text-rose-300">Success stories</p>
        <h2 id="stories" className="mt-2 text-2xl font-semibold md:text-4xl">What teams have done with it</h2>
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {stories.map((story) => (
            <article key={story.id} className="flex flex-col overflow-hidden rounded-3xl border border-white/[0.06] bg-[#121214]">
              {story.video_url && <LoopVideo src={story.video_url} poster={story.poster_url} label={story.title} className="aspect-video" />}
              <div className="flex flex-1 flex-col p-6 md:p-7">
                <p className="text-xs uppercase tracking-[0.2em] text-gray-500">{story.client}</p>
                {story.result_value && (
                  <p className="mt-3">
                    <span className="text-4xl font-semibold tracking-tight text-white">{story.result_value}</span>
                    <span className="ml-2 text-sm text-gray-300">{story.result_label}</span>
                  </p>
                )}
                <h3 className="mt-3 text-lg font-semibold leading-snug">{story.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-gray-400">{story.summary}</p>
                {story.quote && (
                  <blockquote className="mt-5 border-l border-white/15 pl-4">
                    <Quote className="h-4 w-4 text-gray-500" aria-hidden />
                    <p className="mt-1 text-sm italic text-gray-200">“{story.quote}”</p>
                    {story.quote_by && <footer className="mt-1 text-xs text-gray-500">{story.quote_by}</footer>}
                  </blockquote>
                )}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
