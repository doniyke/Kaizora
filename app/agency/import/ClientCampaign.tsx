"use client";

import { inputClass } from "../ui";

/** Optional client and campaign for everything in an import. */
export function ClientCampaign({
  client,
  campaign,
  onChange,
}: {
  client: string;
  campaign: string;
  onChange: (value: { client: string; campaign: string }) => void;
}) {
  return (
    <div className="grid gap-2 md:col-span-2 md:grid-cols-2">
      <input
        value={client}
        onChange={(event) => onChange({ client: event.target.value, campaign })}
        placeholder="Client or brand (optional)"
        aria-label="Client or brand"
        className={inputClass}
        maxLength={80}
      />
      <input
        value={campaign}
        onChange={(event) => onChange({ client, campaign: event.target.value })}
        placeholder="Campaign or project (optional)"
        aria-label="Campaign or project"
        className={inputClass}
        maxLength={80}
      />
      <p className="text-xs text-gray-500 md:col-span-2">
        Leave blank and the agents read them from your folder names, e.g. Acme / Summer Launch / Reels.
      </p>
    </div>
  );
}
