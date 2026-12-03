import { appEnv, isStagingEnv } from "@/lib/appEnv";

export default function EnvironmentBadge() {
  if (!isStagingEnv) return null;

  return (
    <div
      // A tab on the screen's top edge: lower down it covered a page's own buttons (Create Asset, 2026-11-30).
      className="pointer-events-none fixed left-1/2 top-0 z-[100] -translate-x-1/2 rounded-b-lg bg-amber-400 px-3 py-0.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-black"
      aria-label={`${appEnv} environment badge`}
    >
      Staging
    </div>
  );
}
