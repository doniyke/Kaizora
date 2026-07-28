import { appEnv, isStagingEnv } from "@/lib/appEnv";

export default function EnvironmentBadge() {
  if (!isStagingEnv) return null;

  return (
    <div
      className="pointer-events-none fixed right-4 top-20 z-[100] rounded-full border border-amber-300/40 bg-amber-400 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.28em] text-black shadow-[0_0_30px_rgba(251,191,36,0.35)]"
      aria-label={`${appEnv} environment badge`}
    >
      Staging Environment
    </div>
  );
}
