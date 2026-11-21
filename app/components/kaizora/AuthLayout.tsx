"use client";

import type { ComponentType, ReactNode } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import Image from "next/image";
import StudioBackdrop, { STAGE_BG } from "@/app/remix/studio/[projectId]/StudioBackdrop";
import logoSrc from "@/public/logo.png";

const CINEMATIC_VIDEO =
  "https://media.base44.com/videos/public/6a6984ae3df2ae3b9c071a1c/321c6a8a4_Kling_Style_Clip.mp4";

function BrandMark() {
  return (
    <Link href="/" className="inline-flex items-center gap-2 group">
      <Image src={logoSrc} alt="KAIZORA" width={36} height={36} className="w-9 h-9" />
      <span className="text-[#ff3344] font-bold tracking-[0.2em] text-sm">KAIZORA</span>
    </Link>
  );
}

export default function AuthLayout({
  icon: Icon,
  title,
  subtitle,
  footer,
  children,
}: {
  icon?: ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    // The landing page's stage: near black with its dots (Davis 2026-11-21: every page in the landing page's look).
    <div className="relative min-h-screen flex text-white overflow-hidden" style={{ background: STAGE_BG }}>
      <StudioBackdrop fixed />

      {/* Left cinematic panel */}
      <div className="hidden lg:flex relative w-1/2 items-center justify-center overflow-hidden border-r border-white/5">
        <video
          autoPlay
          loop
          muted
          playsInline
          className="absolute inset-0 w-full h-full object-cover opacity-35"
          src={CINEMATIC_VIDEO}
        />
        <div
          className="absolute inset-0"
          style={{
            background: "linear-gradient(135deg, rgba(8,8,10,0.6), rgba(8,8,10,0.92))",
          }}
        />
        <div className="relative z-10 px-16 max-w-md">
          <BrandMark />
          <h2 className="mt-12 font-display font-bold text-4xl leading-[1.05] tracking-tight">
            Recycle. Remix.
            <br />
            <span className="text-rose-400">Resell.</span>
          </h2>
          <p className="mt-5 text-zinc-400 text-base leading-relaxed">
            The world&apos;s premier agentic marketplace for AI-generated content — built by AI
            content creators, for AI content creators.
          </p>
          <div className="mt-10 flex items-center gap-3 text-xs tracking-[0.3em] uppercase text-zinc-500">
            <span className="h-px w-8 bg-[#ff3344]/60" />
            For visionary creators
          </div>
        </div>
      </div>

      {/* Right form panel */}
      <div className="relative z-10 flex-1 flex items-center justify-center px-6 py-12">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: "easeOut" }}
          className="w-full max-w-md"
        >
          <div className="lg:hidden mb-8 flex justify-center">
            <BrandMark />
          </div>

          <div className="text-center mb-8">
            {Icon && (
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-white/[0.06] mb-4">
                <Icon className="w-5 h-5 text-gray-200" />
              </div>
            )}
            <h1 className="text-3xl font-semibold tracking-tight text-white">{title}</h1>
            {subtitle && <p className="text-zinc-400 mt-2 text-sm">{subtitle}</p>}
          </div>

          <div className="rounded-2xl border border-white/[0.06] bg-[#121214] p-6 sm:p-8 shadow-[0_14px_36px_rgba(0,0,0,0.4)]">{children}</div>

          {footer && <p className="text-center text-sm text-zinc-400 mt-6">{footer}</p>}
        </motion.div>
      </div>
    </div>
  );
}
