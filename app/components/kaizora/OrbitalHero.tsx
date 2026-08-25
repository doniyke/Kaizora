"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useRouter } from "next/navigation";
import { Image } from "./Image";
import HeroSideCopy, { LEFT_PANEL, RIGHT_PANEL } from "./HeroSideCopy";

/**
 * The hero CTA keeps one label across every phase. Each phase still carries
 * its own `cta` copy from the Base44 source, but the button no longer swaps
 * text as the carousel advances.
 */
const HERO_CTA = "Explore Marketplace";

/**
 * Link to the hosted product demo recording. The Riverside clip below is the
 * shipped default; NEXT_PUBLIC_PRODUCT_DEMO_URL still overrides it per
 * environment when a different cut needs to go out.
 */
const PRODUCT_DEMO_FALLBACK_URL =
  "https://riverside.com/shared/exported-clip/ce96431c86a1c01be08d";
const PRODUCT_DEMO_URL =
  process.env.NEXT_PUBLIC_PRODUCT_DEMO_URL || PRODUCT_DEMO_FALLBACK_URL;
const PRODUCT_DEMO_CTA = "Watch the Product Demo";

const ORB_IMG =
  "https://media.base44.com/images/public/6a6984ae3df2ae3b9c071a1c/00ac9dd39_generated_image.png";
const ORB_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/e62a7b4ba_Liquid_Orb.mp4";
const PULSE_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/d9dfdfc32_Pulse_Model_Video.mp4";

const KLING_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/321c6a8a4_Kling_Style_Clip.mp4";
const VEO_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/485cff1f7_Veo_Style_Clip.mp4";
const RUNWAY_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/887ea9086_Runway_City_V2.mp4";
const HAILUO_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/adc06f75d_Hailuo_Skate_V2.mp4";
const LUMA_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/ce48197e7_Luma_Chef_V2.mp4";
const SPACE_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/87257326f_Spacewalk_Clip.mp4";
const ROCKET_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/6318c604f_Rocket_Launch_Clip.mp4";
const ROBOT_SOLDIER_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/9ae192b0e_Robot_Soldiers_Clip.mp4";
const TIKTOK_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/e3473939d_TikTok_Dance_Clip.mp4";
const ROBOT_YOUTUBER_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/c73e2de86_Robot_YouTuber_Clip.mp4";
const NEON_CITY_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/a0ef1f6e8_Neon_City_Flythrough_Clip.mp4";

type Media = { type: "video" | "image"; src: string; poster?: string };

type Phase = {
  key: string;
  eyebrow: string;
  title: string;
  accent: string;
  sub: string;
  body: string;
  cta: string;
  media: Media;
  duration?: number;
  overlay?: string;
};

const PHASES: Phase[] = [
  {
    key: "hero",
    eyebrow: "THE WORLD'S PREMIER AI MARKETPLACE",
    title: "The Agentic\nCommerce Platform",
    accent: "AI-Content Creators",
    sub: "Recycle. Remix. Resell.",
    body: "Unlocking the untapped value hidden inside AI-generated content.",
    cta: "Explore Marketplace",
    media: { type: "video", src: ORB_VIDEO, poster: ORB_IMG },
  },
  {
    key: "kling",
    eyebrow: "KLING · 4K CINEMATIC",
    title: "Perfect camera\nmotion, rendered",
    accent: "by Kling",
    sub: "Smooth dolly tracking · character consistency",
    body: "A flowing gown, an obsidian corridor — every frame composed by a frontier model.",
    cta: "Watch the Reel",
    media: { type: "video", src: KLING_VIDEO },
  },
  {
    key: "veo",
    eyebrow: "VEO · 4K SLOW MOTION",
    title: "Liquid metal,\nin motion",
    accent: "by Veo",
    sub: "Volumetric light · push-in camera",
    body: "Every shimmer of fabric and light captured in cinematic slow-motion.",
    cta: "Play the Shot",
    media: { type: "video", src: VEO_VIDEO },
  },
  {
    key: "runway",
    eyebrow: "RUNWAY GEN-3 · 4K",
    title: "Walking the\ncity night",
    accent: "by Runway",
    sub: "Tracking shot · natural stride",
    body: "A figure in a tailored suit moves through neon streets — the camera tracks with flawless motion.",
    cta: "See the Walk",
    media: { type: "video", src: RUNWAY_VIDEO },
  },
  {
    key: "hailuo",
    eyebrow: "HAILUO · 4K",
    title: "Air on\nthe ramp",
    accent: "by Hailuo",
    sub: "Follow camera · slow motion",
    body: "A skater launches off the ramp — the camera follows the arc with smooth, natural motion.",
    cta: "Watch the Trick",
    media: { type: "video", src: HAILUO_VIDEO },
  },
  {
    key: "luma",
    eyebrow: "LUMA DREAM MACHINE · 4K",
    title: "Precision\non the plate",
    accent: "by Luma",
    sub: "Push-in camera · natural hands",
    body: "A chef plates with deliberate precision — the camera pushes in with fluid, realistic motion.",
    cta: "See the Craft",
    media: { type: "video", src: LUMA_VIDEO },
  },
  {
    key: "space",
    eyebrow: "REALISTIC · 4K SPACE",
    title: "Drifting\nabove Earth",
    accent: "in orbit",
    sub: "Weightless slow-motion · ultra-real",
    body: "An astronaut floats outside the station while Earth glows below — the kind of shot that breaks the feed.",
    cta: "Watch the Drift",
    media: { type: "video", src: SPACE_VIDEO },
  },
  {
    key: "rocket",
    eyebrow: "TRENDING · 4K LAUNCH",
    title: "Liftoff\nat golden hour",
    accent: "full thrust",
    sub: "Slow-motion ascent · billowing smoke",
    body: "A rocket ignites and rises through the clouds — every frame engineered for maximum shareability.",
    cta: "Feel the Thrust",
    media: { type: "video", src: ROCKET_VIDEO },
  },
  {
    key: "robot-soldiers",
    eyebrow: "VIRAL · 4K SCI-FI",
    title: "Robots\nin formation",
    accent: "marching in",
    sub: "Glowing visors · cinematic haze",
    body: "A squad of robot soldiers advances toward the lens — the sci-fi shot everyone's been recreating.",
    cta: "Watch the March",
    media: { type: "video", src: ROBOT_SOLDIER_VIDEO },
  },
  {
    key: "tiktok",
    eyebrow: "TRENDING · 4K DANCE",
    title: "The viral\ndance, nailed",
    accent: "silly & fun",
    sub: "Locked camera · full-body energy",
    body: "A creator hits the trending dance — the kind of clip that racks up millions overnight.",
    cta: "Join the Trend",
    media: { type: "video", src: TIKTOK_VIDEO },
  },
  {
    key: "robot-youtuber",
    eyebrow: "TRENDING · 4K CREATOR",
    title: "A robot\nrunning the channel",
    accent: "now streaming",
    sub: "Ring light · talking to camera",
    body: "A humanoid robot content creator films its own show — the AI-influencer format taking over feeds.",
    cta: "Tune In",
    media: { type: "video", src: ROBOT_YOUTUBER_VIDEO },
  },
  {
    key: "neon-city",
    eyebrow: "VIRAL · 4K FLYTHROUGH",
    title: "Through the\nneon city",
    accent: "at full speed",
    sub: "FPV drone · holographic skyline",
    body: "A screaming FPV flythrough of a futuristic skyline — the cinematic loop that lives on every explore page.",
    cta: "Take the Ride",
    media: { type: "video", src: NEON_CITY_VIDEO },
  },
  {
    key: "pulse-model",
    eyebrow: "PULSE · 4K PORTRAIT",
    title: "Hyper-real\nskin & light",
    accent: "by Pulse",
    sub: "Rim lighting · character consistency",
    body: "Avant-garde portraiture with hyper-realistic skin textures and dramatic lighting.",
    cta: "See the Portrait",
    media: { type: "video", src: PULSE_VIDEO },
  },
];

const LIQUID_BASE: Phase = {
  key: "liquid",
  eyebrow: "THE KAIZORA ORB",
  title: "Liquid\nintelligence",
  accent: "at rest",
  sub: "Mercury, refracting.",
  body: "The Orb breathes between every transmission from the models.",
  cta: "Continue",
  duration: 4200,
  media: { type: "video", src: ORB_VIDEO, poster: ORB_IMG },
};

const LIQUID_VARIANTS: Phase[] = [
  { ...LIQUID_BASE, overlay: "recycle" },
  { ...LIQUID_BASE, overlay: "agentic" },
  { ...LIQUID_BASE, overlay: "studio" },
  { ...LIQUID_BASE, overlay: "decision" },
  { ...LIQUID_BASE, overlay: "creators" },
];

const SEQUENCE: Phase[] = PHASES.flatMap((p, i) =>
  i < PHASES.length - 1 ? [p, LIQUID_VARIANTS[i % LIQUID_VARIANTS.length]] : [p]
);

const overlayShadow = { textShadow: "0 2px 24px rgba(0,0,0,0.7)" };

function LiquidOverlay({ overlay }: { overlay?: string }) {
  const big = "text-[#ff3344] font-display font-bold text-4xl sm:text-5xl tracking-tight";
  const mid = "text-[#ff3344] font-display font-bold text-3xl sm:text-4xl tracking-tight";
  const small = "text-[#ff3344] font-display font-bold text-2xl sm:text-3xl tracking-tight";

  if (overlay === "agentic") {
    return (
      <>
        <span className={big} style={overlayShadow}>Agentic</span>
        <span className={big} style={overlayShadow}>Marketplace</span>
      </>
    );
  }
  if (overlay === "studio") {
    return (
      <>
        <span className={big} style={overlayShadow}>Remix</span>
        <span className={big} style={overlayShadow}>Studio</span>
      </>
    );
  }
  if (overlay === "decision") {
    return (
      <>
        <span className={big} style={overlayShadow}>Decision</span>
        <span className={big} style={overlayShadow}>Layer</span>
      </>
    );
  }
  if (overlay === "creators") {
    return (
      <>
        <span className={small} style={overlayShadow}>For AI Content Creators</span>
        <span className={small} style={overlayShadow}>By AI Content Creators</span>
      </>
    );
  }
  return (
    <>
      <span className={mid} style={overlayShadow}>Recycle.</span>
      <span className={mid} style={overlayShadow}>Remix.</span>
      <span className={mid} style={overlayShadow}>Resell.</span>
      <span
        className="mt-3 text-[#ff3344]/85 text-[11px] tracking-[0.3em] uppercase"
        style={{ textShadow: "0 2px 12px rgba(0,0,0,0.7)" }}
      >
        AI Generated Content
      </span>
    </>
  );
}

export default function OrbitalHero() {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const phase = SEQUENCE[index];
  const nextMedia = SEQUENCE[(index + 1) % SEQUENCE.length].media;

  useEffect(() => {
    const t = setTimeout(
      () => setIndex((i) => (i + 1) % SEQUENCE.length),
      phase.duration || 6000
    );
    return () => clearTimeout(t);
  }, [index, phase.duration]);

  return (
    <section
      id="hero"
      className="relative min-h-screen w-full flex items-center justify-center overflow-hidden pt-28"
    >
      {/* Ambient background */}
      <div className="absolute inset-0 pointer-events-none">
        <div
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[80vw] h-[80vw] rounded-full opacity-40"
          style={{
            background:
              "radial-gradient(circle, rgba(255,51,68,0.12) 0%, rgba(255,85,119,0.06) 40%, transparent 70%)",
          }}
        />
        <div
          className="absolute inset-0"
          style={{ background: "radial-gradient(ellipse at center, transparent 0%, #101012 75%)" }}
        />
      </div>

      {/* Screen */}
      <div className="relative z-10 flex flex-col items-center px-6">
        <div className="flex w-full max-w-375 items-center justify-center gap-8 xl:gap-12 2xl:gap-20">
          {/* Side copy — flanks the Orb from lg up, stacks below it otherwise */}
          <HeroSideCopy
            panel={LEFT_PANEL}
            align="left"
            delay={0.15}
            className="hidden lg:flex w-64 xl:w-75 2xl:w-85 shrink-0"
          />

          <div className="relative w-[min(72vw,500px)] lg:w-[min(36vw,440px)] xl:w-[min(72vw,500px)] aspect-[3/4] shrink-0">
            {/* Screen media */}
            <div className="relative w-full h-full rounded-[1.5rem] overflow-hidden bg-[#101012]">
              <AnimatePresence initial={false}>
                <motion.div
                  key={`${phase.key}-${phase.overlay ?? ""}-${index}`}
                  initial={{ opacity: 0, scale: 1.04 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{
                    opacity: { duration: 0.6, ease: "easeInOut" },
                    scale: { duration: 1.2, ease: "easeInOut" },
                  }}
                  className="absolute inset-0"
                >
                  {phase.media.type === "video" ? (
                    <video
                      src={phase.media.src}
                      poster={phase.media.poster}
                      autoPlay
                      loop
                      muted
                      playsInline
                      preload="auto"
                      className="w-full h-full object-cover object-center"
                    />
                  ) : (
                    <Image
                      src={phase.media.src}
                      alt="Kaizora Screen"
                      fittingType="fill"
                      className="w-full h-full"
                    />
                  )}
                  {phase.key === "liquid" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center px-4">
                      <LiquidOverlay overlay={phase.overlay} />
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
    
            {/* Warm the next clip so it has frames ready the moment it mounts */}
            {nextMedia.type === "video" && (
              <video
                key={nextMedia.src}
                src={nextMedia.src}
                muted
                playsInline
                preload="auto"
                aria-hidden
                className="absolute w-px h-px opacity-0 pointer-events-none"
              />
            )}
    
            {/* Phase dots */}
            <div className="absolute -bottom-10 left-1/2 -translate-x-1/2 flex items-center gap-2">
              {PHASES.map((p, i) => {
                const target = i * 2;
                return (
                  <button
                    key={p.key}
                    onClick={() => setIndex(target)}
                    className="group relative h-2 transition-all"
                    style={{ width: index === target ? 32 : 8 }}
                    aria-label={p.key}
                  >
                    <span
                      className={`absolute inset-0 rounded-full ${
                        index === target ? "bg-[#ff3344]" : "bg-white/25"
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          <HeroSideCopy
            panel={RIGHT_PANEL}
            align="right"
            delay={0.3}
            className="hidden lg:flex w-64 xl:w-75 2xl:w-85 shrink-0"
          />
        </div>

        {/* Text phase */}
        <div className="mt-20 sm:mt-24 text-center max-w-3xl">
          <AnimatePresence mode="wait">
            <motion.div
              key={`${phase.key}-${phase.overlay ?? ""}-${index}`}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -24 }}
              transition={{ duration: 0.7, ease: "easeOut" }}
            >
              <p className="text-[11px] sm:text-xs tracking-[0.35em] text-zinc-400 mb-5 uppercase">
                {phase.eyebrow}
              </p>
              <h1 className="font-display font-bold leading-[1.02] tracking-[-0.04em] text-4xl sm:text-6xl lg:text-7xl text-white whitespace-pre-line">
                {phase.title}{" "}
                <span className="text-gradient-cyan">{phase.accent}</span>
              </h1>
              <p className="mt-6 text-lg font-semibold text-[#ff3344]">{phase.sub}</p>
              <p className="mt-2 text-base text-zinc-300">{phase.body}</p>
              <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                <button
                  onClick={() => router.push("/marketplace")}
                  className="inline-flex items-center gap-2 rounded-full px-8 py-4 border border-[#ff3344] text-white font-semibold text-sm hover:border-[#D90429] hover:bg-[#D90429]/10 hover:shadow-[0_0_14px_rgba(217,4,41,0.91),0_0_28px_rgba(217,4,41,0.46)] transition group"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2l1.5 6.5L20 10l-6.5 1.5L12 18l-1.5-6.5L4 10l6.5-1.5z" />
                  </svg>
                  {HERO_CTA}
                </button>
                {PRODUCT_DEMO_URL && (
                  <a
                    href={PRODUCT_DEMO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-full px-8 py-4 border border-white/20 text-white font-semibold text-sm hover:border-white/50 hover:bg-white/5 transition"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    {PRODUCT_DEMO_CTA}
                  </a>
                )}
              </div>
              <p className="mt-6 text-xs tracking-widest text-zinc-500 uppercase">
                For visionary creators worldwide
              </p>
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Below lg the side copy has nowhere to sit, so it stacks under the hero copy */}
        <div className="lg:hidden mt-16 grid gap-12 sm:grid-cols-2 w-full max-w-3xl text-left">
          <HeroSideCopy panel={LEFT_PANEL} align="left" />
          <HeroSideCopy panel={RIGHT_PANEL} align="right" />
        </div>
      </div>
    </section>
  );
}
