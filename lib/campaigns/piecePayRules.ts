// Pay per piece (Charles 2026-11-16: "if there are multiple pieces to a campaign it needs to be
// approve and paid for as they are delivered", then "OK to build? Yes"). Like Fiverr milestones: the
// brand pays the full price up front and KAIZORA holds it; each piece the brand approves pays the
// creator that piece's share at once and unlocks its original. Pieces are worth the same (the
// cancellation rules count them the same way). Pure.

/**
 * The creator's share for one piece, in cents. Shares are cut so that all of them add up to exactly
 * the creator's part: piece i of n gets floor((i+1)·c/n) − floor(i·c/n).
 */
export function pieceShareCents(creatorCents: number, pieces: number, index: number): number {
  const c = Math.max(0, Math.floor(creatorCents));
  const n = Math.max(1, Math.floor(pieces));
  const i = Math.min(n - 1, Math.max(0, Math.floor(index)));
  return Math.floor(((i + 1) * c) / n) - Math.floor((i * c) / n);
}

/**
 * What is already paid for approved pieces, as a share of the creator's part (basis points, rounded
 * up). A cancellation never gives the creator less: approved pieces are paid for good.
 */
export function paidShareBps(paidCents: number, creatorCents: number): number {
  if (creatorCents <= 0 || paidCents <= 0) return 0;
  return Math.min(10000, Math.ceil((paidCents / creatorCents) * 10000));
}

/** What is left to send when the whole payout is released (final approval or a cancellation). */
export function remainingPayoutCents(targetCents: number, piecesCents: number): number {
  return Math.max(0, Math.round(targetCents) - Math.max(0, Math.round(piecesCents)));
}
