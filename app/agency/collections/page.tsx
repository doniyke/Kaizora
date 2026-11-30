"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { agencyFetch, postJson } from "@/lib/agency/client";
import { EmptyState, inputClass, Notice, Panel, primaryButtonClass, relativeTime } from "../ui";

interface CollectionCard {
  id: string;
  name: string;
  description: string | null;
  updated_at: string;
  item_count: number;
  cover_urls: string[];
  active_links: number;
  total_views: number;
}

export default function AgencyCollectionsPage() {
  const router = useRouter();
  const [collections, setCollections] = useState<CollectionCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    agencyFetch<{ collections: CollectionCard[] }>("/api/agency/collections")
      .then((data) => {
        if (!cancelled) setCollections(data.collections);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { collection } = await postJson<{ collection: { id: string } }>("/api/agency/collections", { name });
      router.push(`/agency/collections/${collection.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <Panel
        title="Client links"
        description="Group files into a collection and send a client a private link to it. Only people you send the link to can open it, and clients don't need a KAIZORA account."
      >
        <form onSubmit={create} className="flex flex-wrap gap-2">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="New collection, e.g. Acme spring campaign"
            className={`${inputClass} min-w-56 flex-1`}
            maxLength={120}
            aria-label="Collection name"
          />
          <button type="submit" className={primaryButtonClass} disabled={busy || !name.trim()}>
            {busy ? "Creating…" : "Create collection"}
          </button>
        </form>
        <p className="mt-3 text-xs text-gray-500">
          You can also select files in the{" "}
          <Link href="/agency/library" className="text-red-300 hover:text-red-200">
            library
          </Link>{" "}
          and choose “Add to collection”.
        </p>
      </Panel>

      {error && <Notice tone="error">{error}</Notice>}

      {collections === null && !error ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-56 bg-white/10" />
          ))}
        </div>
      ) : collections && collections.length === 0 ? (
        <EmptyState title="No collections yet">
          Create one above, then add files and send your client a private link.
        </EmptyState>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(collections ?? []).map((collection) => (
            <Link
              key={collection.id}
              href={`/agency/collections/${collection.id}`}
              className="group overflow-hidden rounded-[24px] border border-white/10 bg-white/[0.03] transition-colors hover:border-white/20"
            >
              <div
                className="grid aspect-[2/1] gap-0.5 bg-black/50"
                style={{ gridTemplateColumns: `repeat(${Math.max(1, collection.cover_urls.length)}, minmax(0, 1fr))` }}
              >
                {collection.cover_urls.length === 0 ? (
                  <div className="flex items-center justify-center text-3xl opacity-40" aria-hidden>
                    🗂
                  </div>
                ) : (
                  collection.cover_urls.map((url) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={url} src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ))
                )}
              </div>
              <div className="p-4">
                <p className="truncate text-sm text-white">{collection.name}</p>
                <p className="mt-1 text-xs text-gray-500">
                  {collection.item_count.toLocaleString("en-US")} {collection.item_count === 1 ? "file" : "files"} ·{" "}
                  {collection.active_links > 0
                    ? `${collection.active_links} active ${collection.active_links === 1 ? "link" : "links"} · ${collection.total_views.toLocaleString("en-US")} views`
                    : "Not shared yet"}
                </p>
                <p className="mt-1 text-[11px] text-gray-400">Updated {relativeTime(collection.updated_at)}</p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
