/**
 * The access token from an `Authorization: Bearer <token>` header, or null.
 *
 * Kept free of server imports so it can be unit-tested without a Supabase
 * client; `requireRemixUser` in ./auth.ts does the actual verification.
 */
export function parseBearerToken(authHeader: string | null | undefined): string | null {
  if (!authHeader) return null;

  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return null;

  const token = match[1].trim();
  return token.length > 0 ? token : null;
}
