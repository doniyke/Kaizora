"use client";

// The photos a visitor adds before signing up (lib/visitorPhotos.ts): small thumbnails in the prompt box's
// elements row, each with a remove button. They stay on this device until the studio adds them.

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { showGlobalToast } from "@/lib/globalToast";
import { MAX_VISITOR_PHOTOS, keepVisitorPhotos, loadVisitorPhotos, mergeVisitorPhotos } from "@/lib/visitorPhotos";

type Photo = { id: string; file: File; url: string };

const withUrls = (files: File[]): Photo[] => files.map((file, i) => ({ id: `${file.name}-${file.size}-${file.lastModified}-${i}`, file, url: URL.createObjectURL(file) }));

/** The visitor's photos, kept in this browser; `pick()` opens the file picker. */
export function useVisitorPhotos() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const input = useRef<HTMLInputElement | null>(null);
  const current = useRef<Photo[]>([]);
  useEffect(() => {
    current.current = photos;
  }, [photos]);

  // Back on the page (or back from an email link, still signed out): the photos are still here.
  useEffect(() => {
    let live = true;
    void loadVisitorPhotos().then((files) => {
      if (live && files.length) setPhotos((now) => (now.length ? now : withUrls(files)));
    });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => () => current.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const add = useCallback((picked: File[]) => {
    const now = current.current;
    const { kept, skipped } = mergeVisitorPhotos(now.map((p) => p.file), picked);
    const added = withUrls(kept.slice(now.length));
    const next = [...now, ...added];
    setPhotos(next);
    void keepVisitorPhotos(next.map((p) => p.file));
    if (skipped > 0) {
      showGlobalToast("error", next.length >= MAX_VISITOR_PHOTOS ? `Up to ${MAX_VISITOR_PHOTOS} photos: a person, a product, an outfit, a style.` : "Only photos (JPG, PNG, WebP or HEIC) up to 15 MB can be added.");
    }
  }, []);

  const remove = useCallback((id: string) => {
    const gone = current.current.find((p) => p.id === id);
    if (gone) URL.revokeObjectURL(gone.url);
    const next = current.current.filter((p) => p.id !== id);
    setPhotos(next);
    void keepVisitorPhotos(next.map((p) => p.file));
  }, []);

  const pick = useCallback(() => input.current?.click(), []);

  const picker = (
    <input
      ref={input}
      type="file"
      accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
      multiple
      className="hidden"
      onChange={(e) => {
        const list = Array.from(e.target.files ?? []);
        e.target.value = "";
        if (list.length) add(list);
      }}
    />
  );

  return { photos, add, remove, pick, picker };
}

/** The thumbnails, in the elements row. */
export function VisitorPhotoChips({ photos, onRemove }: { photos: Photo[]; onRemove: (id: string) => void }) {
  if (!photos.length) return null;
  return (
    <>
      {photos.map((p, i) => (
        <span key={p.id} className="group relative flex">
          <span className="relative block h-8 w-8 overflow-hidden rounded-md bg-white/[0.06]" title={`${p.file.name} · stays on this device until you sign up`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.url} alt={`Your photo ${i + 1}`} className="h-full w-full object-cover" />
          </span>
          <button
            type="button"
            onClick={() => onRemove(p.id)}
            aria-label={`Remove photo ${i + 1}`}
            className="absolute -right-1.5 -top-1.5 grid h-4 w-4 place-items-center rounded-full bg-black/80 text-gray-200 opacity-100 ring-1 ring-white/20 hover:text-white sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100"
          >
            <X className="h-2.5 w-2.5" aria-hidden />
          </button>
        </span>
      ))}
      <span className="hidden text-[11px] text-gray-500 sm:inline">On your device until you sign up</span>
    </>
  );
}
