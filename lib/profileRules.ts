// Every signed-in account needs its public.profiles row: assets, saved elements, agent memory and more
// point at it (assets_owner_id_fkey). The row is made by the app, not the database, and only on some
// paths (a password sign-in, the /callback page). An account that got its session another way, most
// often the email confirmation link, which signs it in on the landing page, had none: 17 confirmed
// email accounts and 3 Google accounts on production (2026-11-28), from July on, could not list
// anything ("Error creating asset: … violates foreign key constraint assets_owner_id_fkey"). Pure.

type SignedInUser = {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
};

export type NewProfile = {
  id: string;
  display_name: string | null;
  avatar_url: string;
  bio: string | null;
  twitter_url: string | null;
  linkedin_url: string | null;
  website_url: string | null;
  date_of_birth: string | null;
  role: "user";
};

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** A date of birth only when it is a real calendar date (the column is a date; anything else would fail the insert). */
export function birthDate(value: unknown): string | null {
  const s = text(value);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}

/** The profile an account starts with, from what it gave at sign-up (the same fields the sign-in paths use). */
export function profileFromUser(user: SignedInUser): NewProfile {
  const meta = user.user_metadata ?? {};
  return {
    id: user.id,
    display_name: text(meta.full_name) ?? text(meta.name) ?? text(user.email),
    avatar_url: text(meta.avatar_url) ?? "",
    bio: text(meta.bio),
    twitter_url: text(meta.twitter_url),
    linkedin_url: text(meta.linkedin_url),
    website_url: text(meta.website_url),
    date_of_birth: birthDate(meta.date_of_birth),
    role: "user",
  };
}
