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
import AgentPrompt, { type FrontDoor } from "./remix/studio/[projectId]/AgentPrompt";
import { AGENT_RESTORE_EVENT } from "./remix/studio/[projectId]/AgentChat";
import { AgentBadge } from "./remix/studio/[projectId]/AgentShowcase";
import StudioBackdrop from "./remix/studio/[projectId]/StudioBackdrop";
import { parsePrefs, readPrefsRaw, readQuality, savePrefs, saveQuality, watchChoices } from "./remix/studio/[projectId]/studioChoices";
import { DEFAULT_QUALITY } from "@/lib/remix/qualityRules";
import { clearPending, pendingDestination, readPending, savePending } from "@/lib/landingPending";
import SidePanel, { landingCreateItems } from "./components/kaizora/SidePanel";
import PhoenixMark from "./components/kaizora/PhoenixMark";
import { openAuth } from "./components/kaizora/AuthModal";
import { useWelcomeCredits } from "./components/kaizora/useWelcomeCredits";
import { useSiteAccount } from "./components/useSiteAccount";
import Footer from "./components/Footer";
import ExampleWall from "./components/kaizora/landing/ExampleWall";
import MarketplacePreview from "./components/kaizora/landing/MarketplacePreview";
import MoreFromKaizora from "./components/kaizora/landing/MoreFromKaizora";
import { usePublicWork } from "./components/kaizora/landing/usePublicWork";

const ASKS: Record<Parameters<FrontDoor["gate"]>[0], { title: string; reason: (credits: number | null) => string }> = {
  generate: {
    title: "Sign up free to generate",
    reason: (c) => `Your prompt is saved. Sign up and it starts right away${c ? ` on your ${c.toLocaleString("en-US")} free credits` : ""}.`,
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
      if (!started.text && !started.library) clearPending(window.localStorage);
      if (go) router.replace(go);
    } else if (started.text) {
      window.dispatchEvent(new CustomEvent(AGENT_RESTORE_EVENT, { detail: started.text }));
    }
  }, [account.mounted, account.user, router]);

  const gate: FrontDoor["gate"] = (action, text) => {
    if (!account.mounted) return;
    savePending(window.localStorage, { text, send: action === "generate", enhance: action === "enhance", library: action === "elements" });
    // Signed in: straight on into the studio with it.
    if (account.user) {
      router.push("/remix/studio/new");
      return;
    }
    const ask = ASKS[action];
    openAuth({ mode: "signup", title: ask.title, reason: ask.reason(welcome?.credits ?? null) });
  };

  const creditsChip = !account.mounted ? null : signedIn ? (
    <span className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-white/10 text-[12px] text-gray-200 tabular-nums whitespace-nowrap">
      <Zap className="w-3.5 h-3.5 text-red-400" aria-hidden />
      {account.credits.toLocaleString("en-US")} credits
    </span>
  ) : welcome ? (
    <span className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-emerald-400/25 bg-emerald-400/10 text-[12px] text-emerald-200 whitespace-nowrap">
      <Gift className="w-3.5 h-3.5" aria-hidden />
      {welcome.credits.toLocaleString("en-US")} free credits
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
                  <PhoenixMark size={76} />
                  <AgentBadge />
                </div>
              ),
              subtitle,
              credits: creditsChip,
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
