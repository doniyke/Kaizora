"use client";

/**
 * Everything imported into an Enterprise workspace stays private: shared with clients through client links, never
 * put on the marketplace (Charles 2026-11-30: "The majority of enterprise agencies will not list on the Marketplace.
 * I'm not sure if it needs to be an option."). The panels always send keep_private.
 */
export function KeepPrivate() {
  return (
    <p className="text-xs text-gray-400 md:col-span-2">
      <span aria-hidden>🔒 </span>Everything you import stays private to your workspace. Share files with a client
      through a client link.
    </p>
  );
}
