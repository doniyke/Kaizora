"use client";

import { useAgency } from "../context";

/** "This is client work": every file from the import is private, never listed. */
export function KeepPrivate({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  const { account } = useAgency();
  if (account.vault_mode) {
    return (
      <p className="text-xs text-sky-200 md:col-span-2">
        <span aria-hidden>🔒 </span>Private Vault is on, so nothing from this import will be listed.
      </p>
    );
  }
  return (
    <label className="flex items-start gap-3 rounded-xl border border-white/10 px-3 py-2 md:col-span-2">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 accent-red-500"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <span className="text-sm text-white">Keep these files private</span>
        <span className="block text-xs text-gray-400">
          Client or NDA work. They&apos;re analyzed and audited like everything else but never listed on the marketplace.
          You can share them through a private client link.
        </span>
      </span>
    </label>
  );
}
