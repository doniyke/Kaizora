"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { inputClass, Notice, primaryButtonClass, secondaryButtonClass } from "../ui";

interface CollectionOption {
  id: string;
  name: string;
  item_count: number;
}

/** Put library files into a collection, or a new one, to share with a client. */
export function AddToCollectionDialog({
  assetIds,
  onClose,
  onDone,
}: {
  assetIds: string[];
  onClose: () => void;
  onDone?: (message: string) => void;
}) {
  const [collections, setCollections] = useState<CollectionOption[] | null>(null);
  const [choice, setChoice] = useState<string>("new");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ id: string; name: string; count: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ collections: CollectionOption[] }>("/api/agency/collections")
      .then((data) => {
        if (cancelled) return;
        setCollections(data.collections);
        if (data.collections.length > 0) setChoice(data.collections[0].id);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      let target: { id: string; name: string };
      let count = assetIds.length;
      if (choice === "new") {
        const created = await postJson<{ collection: { id: string; name: string } }>("/api/agency/collections", {
          name,
          asset_ids: assetIds,
        });
        target = created.collection;
      } else {
        const result = await postJson<{ added: number }>(`/api/agency/collections/${choice}/items`, { ids: assetIds });
        target = { id: choice, name: collections?.find((c) => c.id === choice)?.name ?? "the collection" };
        count = result.added;
      }
      setAdded({ ...target, count });
      onDone?.(`Added ${count.toLocaleString("en-US")} ${count === 1 ? "file" : "files"} to ${target.name}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const files = `${assetIds.length.toLocaleString("en-US")} ${assetIds.length === 1 ? "file" : "files"}`;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="add-to-collection-title">
      <button type="button" className="absolute inset-0 bg-black/70" aria-label="Close" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-[24px] border border-white/10 bg-[#0b0f17] p-5 text-white md:p-6">
        <h2 id="add-to-collection-title" className="text-lg font-light">
          Add {files} to a collection
        </h2>
        <p className="mt-1 text-xs text-gray-400">
          Collections are what you share with clients through a private link. Files stay in your library.
        </p>

        {added ? (
          <div className="mt-5 space-y-4">
            <Notice tone="success">
              Added {added.count.toLocaleString("en-US")} {added.count === 1 ? "file" : "files"} to {added.name}.
            </Notice>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={secondaryButtonClass} onClick={onClose}>
                Done
              </button>
              <Link href={`/agency/collections/${added.id}`} className={primaryButtonClass}>
                Create a client link →
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-5 space-y-4">
            {collections === null && !error && <p className="text-sm text-gray-500">Loading collections…</p>}
            {collections && (
              <fieldset className="space-y-2">
                <legend className="sr-only">Collection</legend>
                {collections.map((collection) => (
                  <label key={collection.id} className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 px-3 py-2 text-sm hover:border-white/20">
                    <input
                      type="radio"
                      name="collection"
                      value={collection.id}
                      checked={choice === collection.id}
                      onChange={() => setChoice(collection.id)}
                      className="accent-red-500"
                    />
                    <span className="flex-1 truncate">{collection.name}</span>
                    <span className="text-xs text-gray-500">{collection.item_count.toLocaleString("en-US")} files</span>
                  </label>
                ))}
                <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 px-3 py-2 text-sm hover:border-white/20">
                  <input
                    type="radio"
                    name="collection"
                    value="new"
                    checked={choice === "new"}
                    onChange={() => setChoice("new")}
                    className="accent-red-500"
                  />
                  <span>New collection</span>
                </label>
              </fieldset>
            )}
            {choice === "new" && (
              <label className="block text-xs text-gray-400">
                Name
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Acme spring campaign"
                  className={`${inputClass} mt-1`}
                  maxLength={120}
                  required
                  autoFocus
                />
              </label>
            )}
            {error && <Notice tone="error">{error}</Notice>}
            <div className="flex justify-end gap-2">
              <button type="button" className={secondaryButtonClass} onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className={primaryButtonClass} disabled={busy || (collections === null && !error) || (choice === "new" && !name.trim())}>
                {busy ? "Adding…" : "Add"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
