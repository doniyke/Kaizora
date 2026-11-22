"use client";

// The landing page is the Remix Studio's front door (Charles 2026-11-21: "3 out of the 4 landing pages
// have the prompt box. With the sign in /sign up pop up when you click generate. This will be our
// approach as well"; Davis: "I wouldn't be opposed to the landing page being the remix studio with the
// buttons in the navbar being on the left side panel"). A visitor sees the studio's own start screen,
// its settings and prices, and their free credits; Generate (or anything that needs an account) asks
// them to sign up, and what they started is carried into the studio once they are in.

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Gift, Zap } from "lucide-react";
import AgentPrompt, { useQualityPrices, type FrontDoor } from "./remix/studio/[projectId]/AgentPrompt";
import { AGENT_RESTORE_EVENT } from "./remix/studio/[projectId]/AgentChat";
import { AgentBadge } from "./remix/studio/[projectId]/AgentShowcase";
import StudioBackdrop from "./remix/studio/[projectId]/StudioBackdrop";
import { parsePrefs, readPrefsRaw, readQuality, savePrefs, saveQuality, watchChoices } from "./remix/studio/[projectId]/studioChoices";
import { DEFAULT_QUALITY } from "@/lib/remix/qualityRules";
import { clearPending, pendingDestination, readPending, savePending } from "@/lib/landingPending";
import SidePanel, { landingCreateItems } from "./components/kaizora/SidePanel";
import PhoenixFire from "./components/kaizora/PhoenixFire";
import { openAuth } from "./components/kaizora/AuthModal";
import { useWelcomeCredits } from "./components/kaizora/useWelcomeCredits";
import { useSiteAccount } from "./components/useSiteAccount";
import Footer from "./components/Footer";
import ExampleWall from "./components/kaizora/landing/ExampleWall";
import MarketplacePreview from "./components/kaizora/landing/MarketplacePreview";
import MoreFromKaizora from "./components/kaizora/landing/MoreFromKaizora";
import { usePublicWork } from "./components/kaizora/landing/usePublicWork";
import { VisitorPhotoChips, useVisitorPhotos } from "./components/kaizora/landing/VisitorPhotos";
import { roughCredits } from "@/lib/landingIdeas";

const ASKS: Record<Parameters<FrontDoor["gate"]>[0], { title: string; reason: (credits: number | null, photos: number) => string }> = {
  generate: {
    title: "Sign up free to generate",
    reason: (c, n) =>
      `Your prompt${n ? ` and ${n === 1 ? "photo are" : `${n} photos are`}` : " is"} saved. Sign up and it starts right away${c ? ` on your ${c.toLocaleString("en-US")} free credits` : ""}.`,
  },
  elements: {
    title: "Sign up free to add your elements",
    reason: () => "Add your characters, products and clothes once, and the agent keeps them the same in every video.",
  },
  enhance: {
    title: "Sign up free to enhance",
    reason: () => "The agent turns your idea into a full pro prompt. What you typed is saved.",
  },
};

export default function HomePage() {
  const router = useRouter();
  const account = useSiteAccount();
  const welcome = useWelcomeCredits();
  const { items: work, loading: workLoading } = usePublicWork();
  const signedIn = Boolean(account.user);
  // Visitors try it before signing up: their own photos go in the box (kept on this device), and the box
  // says what it would cost against their free credits (Davis 2026-11-21).
  const visitorPhotos = useVisitorPhotos();
  const prices = useQualityPrices(!signedIn);

  // The studio's own settings, shared with it (studioChoices.ts). The server draws the defaults; the
  // browser then shows what was saved, without a mismatch.
  const quality = useSyncExternalStore(watchChoices, readQuality, () => DEFAULT_QUALITY);
  const prefsRaw = useSyncExternalStore(watchChoices, readPrefsRaw, () => "{}");
  const prefs = useMemo(() => parsePrefs(prefsRaw), [prefsRaw]);

  // Back from Google or the email link, signed in, with something started: carry it out. A visitor who
  // comes back still signed out finds what they typed in the box.
  const checked = useRef(false);
  useEffect(() => {
    if (!account.mounted || checked.current) return;
    checked.current = true;
    const started = readPending(window.localStorage);
    if (!started) return;
    if (account.user) {
      const go = pendingDestination(started);
      // A prompt or the elements are picked up by the studio; a page is simply opened.
      if (!started.text && !started.library && !started.photos) clearPending(window.localStorage);
      if (go) router.replace(go);
    } else if (started.text) {
      window.dispatchEvent(new CustomEvent(AGENT_RESTORE_EVENT, { detail: started.text }));
    }
  }, [account.mounted, account.user, router]);

  const gate: FrontDoor["gate"] = (action, text) => {
    if (!account.mounted) return;
    // A visitor adds their own photos here, before any account: a person, a product, an outfit, a style.
    if (action === "elements" && !account.user) {
      visitorPhotos.pick();
      return;
    }
    const photos = visitorPhotos.photos.length;
    savePending(window.localStorage, { text, send: action === "generate", enhance: action === "enhance", library: action === "elements", photos });
    // Signed in: straight on into the studio with it.
    if (account.user) {
      router.push("/remix/studio/new");
      return;
    }
    const ask = ASKS[action];
    openAuth({ mode: "signup", title: ask.title, reason: ask.reason(welcome?.credits ?? null, photos) });
  };

  // About what the box would cost as set, against the free credits or the balance.
  const estimate = roughCredits(prices, quality, prefs);
  const free = welcome?.credits ?? 0;

  const creditsChip = !account.mounted ? null : signedIn ? (
    <span
      className={`flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[12px] tabular-nums whitespace-nowrap ${
        estimate && estimate.credits > account.credits ? "border-amber-400/30 text-amber-200" : "border-white/10 text-gray-200"
      }`}
      title={estimate ? `About what this costs${estimate.seconds ? ` as a ${estimate.seconds} s video` : " as an image"}. The agent says the price as it starts.` : undefined}
    >
      <Zap className="w-3.5 h-3.5 text-red-400" aria-hidden />
      {estimate ? `≈${estimate.credits.toLocaleString("en-US")} of your ${account.credits.toLocaleString("en-US")} credits` : `${account.credits.toLocaleString("en-US")} credits`}
    </span>
  ) : welcome ? (
    <span className="flex flex-wrap items-center justify-center gap-1.5">
      <span
        className={`flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[12px] whitespace-nowrap ${
          !estimate || estimate.credits <= free ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200" : "border-white/10 text-gray-200"
        }`}
        title={estimate ? `About what this costs${estimate.seconds ? ` as a ${estimate.seconds} s video` : " as an image"}. The agent says the price as it starts.` : undefined}
      >
        <Gift className="w-3.5 h-3.5" aria-hidden />
        {!estimate
          ? `${free.toLocaleString("en-US")} free credits`
          : estimate.credits <= free
            ? `≈${estimate.credits} credits · free with sign-up`
            : `≈${estimate.credits} credits · ${free} free to start`}
      </span>
      {/* Over the free credits: Budget may fit them, one click away. */}
      {estimate && estimate.credits > free && quality !== "budget" && (() => {
        const budget = roughCredits(prices, "budget", prefs);
        return budget && budget.credits <= free ? (
          <button type="button" onClick={() => saveQuality("budget")} className="h-8 px-2.5 rounded-lg text-[12px] text-emerald-300 hover:text-emerald-200 underline underline-offset-2 whitespace-nowrap">
            Budget: ≈{budget.credits}, free
          </button>
        ) : null;
      })()}
    </span>
  ) : null;

  const subtitle = !account.mounted ? (
    <p className="mt-3 h-6" aria-hidden />
  ) : signedIn ? (
    <p className="mt-3 text-[15px] text-gray-400">
      Describe it and the Kaizora Agent makes it. You have <span className="text-white tabular-nums">{account.credits.toLocaleString("en-US")} credits</span>.
    </p>
  ) : (
    <p className="mt-3 text-[15px] text-gray-400">
      Describe it and press Generate.{" "}
      {welcome ? (
        <>
          Sign up free and get <span className="font-semibold text-emerald-300">{welcome.credits.toLocaleString("en-US")} credits</span> to start.
        </>
      ) : (
        "Sign up free to start."
      )}
    </p>
  );

  // The example wall takes the Marketplace's videos; the marketplace cards show the rest.
  const wallIds = work.filter((w) => w.media.kind === "video").slice(0, 20).map((w) => w.id);

  return (
    <div className="relative min-h-screen text-white lg:flex">
      <StudioBackdrop fixed />
      {visitorPhotos.picker}
      <SidePanel account={account} createItems={landingCreateItems()} />
      <main className="relative z-10 min-w-0 flex-1 pt-14 lg:pt-0">
        <div className="px-4 sm:px-6 lg:px-10 pt-8 sm:pt-10 lg:pt-[7vh] pb-6">
          <AgentPrompt
            hasResult={false}
            references={[]}
            quality={quality}
            onQuality={saveQuality}
            prefs={prefs}
            onPrefs={savePrefs}
            projectId="landing"
            onReferencesChanged={() => undefined}
            frontDoor={{
              gate,
              signedIn,
              top: (
                <div className="flex flex-col items-center gap-5">
                  {/* The fire phoenix (Charles 2026-11-21); the logo mark until its clip is made. */}
                  <PhoenixFire size={190} fallbackSize={76} />
                  <AgentBadge />
                  {/* Kaizora's own line, back in the hero (Charles 2026-11-21: "We kind of lost the Recycle, Remix, Resell messaging"). */}
                  <p data-tagline className="text-[12px] sm:text-[13px] font-semibold uppercase tracking-[0.32em] text-gray-300">
                    Recycle. Remix. <span className="text-rose-400">Resell.</span>
                  </p>
                </div>
              ),
              subtitle,
              credits: creditsChip,
              extras: <VisitorPhotoChips photos={visitorPhotos.photos} onRemove={visitorPhotos.remove} />,
              after: (
                <>
                  <ExampleWall items={work} />
                  <MarketplacePreview items={work} loading={workLoading} skip={wallIds} />
                  <MoreFromKaizora signedIn={signedIn} />
                </>
              ),
            }}
          />
        </div>
        <Footer inPanel />
      </main>
    </div>
  );
}
