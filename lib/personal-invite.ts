/**
 * The personal invite link, proven by email confirmation.
 *
 * The confirmation email links to the homepage as `/#confirm=<token>`. The token
 * sits in the fragment, so it never reaches a server log or a Referer header. The
 * homepage confirms in the background, then keeps the returned share code here so
 * the "Your invite link" row and both share buttons show the personal link.
 *
 * Only a code returned by a successful confirmation is ever saved. Inert unless
 * NEXT_PUBLIC_REFERRAL_REWARDS=enabled (the caller checks the flag).
 */
export const INVITE_KEY = "pl_personal_invite";

const CONFIRM_HASH_RE = /^#confirm=([a-f0-9]{64})$/;
const CODE_RE = /^[a-zA-Z0-9_-]{1,128}$/;

type StorageLike = Pick<Storage, "getItem" | "setItem">;
/** A getter, because merely reading window.localStorage throws where storage is blocked. */
type StorageGetter = () => StorageLike;
const browserStorage: StorageGetter = () => window.localStorage;

/** The confirmation token in a `#confirm=` fragment, or null. */
export function confirmTokenFromHash(hash: string): string | null {
  return CONFIRM_HASH_RE.exec(hash)?.[1] ?? null;
}

export function savedInviteCode(getStorage: StorageGetter = browserStorage): string | null {
  try {
    const code = getStorage().getItem(INVITE_KEY);
    return code && CODE_RE.test(code) ? code : null;
  } catch {
    return null;
  }
}

export function saveInviteCode(code: string, getStorage: StorageGetter = browserStorage): void {
  if (!CODE_RE.test(code)) return;
  try {
    getStorage().setItem(INVITE_KEY, code);
  } catch {
    // Storage unavailable: the link still shows for this visit and is in the welcome email.
  }
}
