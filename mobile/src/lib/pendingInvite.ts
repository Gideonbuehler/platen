/**
 * An invitation to a shared album opened while signed out: kept through
 * signing in (or creating an account), then accepted, landing in the album.
 */
let pending: string | null = null;

export function setPendingInvite(token: string): void {
  pending = token;
}

/** The invitation waiting to be accepted, once. */
export function takePendingInvite(): string | null {
  const token = pending;
  pending = null;
  return token;
}
