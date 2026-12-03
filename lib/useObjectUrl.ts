"use client";

import { useEffect, useState } from "react";

/**
 * One address for a chosen file, kept until the file changes. Made while rendering instead, every key typed
 * in the form gave the preview a new address, so it loaded again and flashed (Charles 2026-11-30: "Why does
 * the image seem to refresh while I'm typing").
 */
export function useObjectUrl(file: Blob | null): string | null {
  const [made, setMade] = useState<{ file: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    // The address exists outside React and has to be given back, so it is made here, not while rendering.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMade({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return made && made.file === file ? made.url : null;
}
