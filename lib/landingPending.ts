// What a visitor started on the landing page before they had an account (Charles 2026-11-21: "the
// user will have access to the page but the features are locked behind sign up and sign in"). It
// waits in this browser through sign-up (an email to confirm, or Google and back), then the studio
// carries it out: the prompt is sent, or the elements library opens, or the page they asked for opens.
// Pure apart from the storage passed in.

/** The prompt boxes hold 6,000 characters (lib/remix/blueprintRules.ts INSTRUCTION_MAX). */
const TEXT_MAX = 6000;

export const LANDING_PENDING_KEY = "kaizora_landing_pending";
/** Long enough to confirm an email; not so long that an old idea is sent by surprise days later. */
export const LANDING_PENDING_TTL_MS = 3 * 60 * 60 * 1000;

export type LandingPending = {
  /** What was typed in the prompt box. */
  text?: string;
  /** Generate was pressed: the agent gets the text as soon as the studio opens. Otherwise it waits in the box. */
  send?: boolean;
  /** Enhance was pressed: the agent writes the text up as a full prompt in the box (nothing is made yet). */
  enhance?: boolean;
  /** Elements & Characters was pressed: the library opens in the studio. */
  library?: boolean;
  /** Photos the visitor added (kept in this browser, lib/visitorPhotos.ts): the studio adds them first. */
  photos?: number;
  /** A page from the side panel that needs an account. */
  next?: string;
  at: number;
};

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Only a path on this site: never another origin ("//evil.com") or a script URL. */
export function safeNext(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  return value.slice(0, 500);
}

function clean(p: Partial<LandingPending>, at: number): LandingPending | null {
  const text = typeof p.text === "string" ? p.text.trim().slice(0, TEXT_MAX) : "";
  const next = safeNext(p.next);
  const library = p.library === true;
  const photos = typeof p.photos === "number" && Number.isFinite(p.photos) ? Math.max(0, Math.min(4, Math.floor(p.photos))) : 0;
  if (!text && !next && !library && !photos) return null;
  return {
    ...(text ? { text } : {}),
    ...(text && p.send === true ? { send: true } : {}),
    ...(text && p.enhance === true && p.send !== true ? { enhance: true } : {}),
    ...(library ? { library: true } : {}),
    ...(photos ? { photos } : {}),
    ...(next && !text && !library && !photos ? { next } : {}),
    at,
  };
}

export function savePending(store: Store, p: Omit<LandingPending, "at">, now = Date.now()): void {
  const value = clean(p, now);
  try {
    if (value) store.setItem(LANDING_PENDING_KEY, JSON.stringify(value));
    else store.removeItem(LANDING_PENDING_KEY);
  } catch {
    /* private mode: it lasts as long as the page does */
  }
}

/** The saved start, if it is still fresh. */
export function readPending(store: Store, now = Date.now()): LandingPending | null {
  try {
    const raw = JSON.parse(store.getItem(LANDING_PENDING_KEY) ?? "null") as Partial<LandingPending> | null;
    if (!raw || typeof raw !== "object" || typeof raw.at !== "number") return null;
    if (now - raw.at > LANDING_PENDING_TTL_MS || raw.at > now + 60_000) return null;
    return clean(raw, raw.at);
  } catch {
    return null;
  }
}

export function clearPending(store: Store): void {
  try {
    store.removeItem(LANDING_PENDING_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** Where a signed-in visitor goes with it: the studio for a prompt, photos or the elements, else the page they asked for. */
export function pendingDestination(p: LandingPending | null): string | null {
  if (!p) return null;
  if (p.text || p.library || p.photos) return "/remix/studio/new";
  return p.next ?? null;
}
