"use client";

// The studio's Quality switch and its Type / Shape / Length / Sound / Voice settings, remembered on this
// device. The landing page shows the same settings (it is the studio's front door), so what a visitor
// picks there is what the studio uses after sign-up.

import { DEFAULT_QUALITY, isQualityTier, type QualityTier } from "@/lib/remix/qualityRules";
import type { Prefs } from "./AgentPrompt";

export const QUALITY_KEY = "kaizora_remix_quality";
export const PREFS_KEY = "kaizora_remix_prefs";
const CHANGED = "kaizora-studio-choices";

/** For useSyncExternalStore: a choice saved here (or in another tab) re-reads it. */
export function watchChoices(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function readQuality(): QualityTier {
  try {
    const saved = window.localStorage.getItem(QUALITY_KEY);
    return isQualityTier(saved) ? saved : DEFAULT_QUALITY;
  } catch {
    return DEFAULT_QUALITY;
  }
}

export function saveQuality(q: QualityTier) {
  try {
    window.localStorage.setItem(QUALITY_KEY, q);
  } catch {
    // Storage blocked: the choice lasts for this visit.
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** The saved settings as stored (a string compares by value, so it suits useSyncExternalStore). */
export function readPrefsRaw(): string {
  try {
    return window.localStorage.getItem(PREFS_KEY) ?? "{}";
  } catch {
    return "{}";
  }
}

export function parsePrefs(raw: string): Prefs {
  try {
    const saved = JSON.parse(raw);
    return saved && typeof saved === "object" ? (saved as Prefs) : {};
  } catch {
    return {};
  }
}

export function readPrefs(): Prefs {
  return parsePrefs(readPrefsRaw());
}

export function savePrefs(p: Prefs) {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {}
  window.dispatchEvent(new Event(CHANGED));
}
