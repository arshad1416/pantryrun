/**
 * Invite URL parsing — pure helpers shared by the QR scanner and tests.
 *
 * Invite links look like `groceryapp://invite?token=<urlencoded JSON>` or
 * `https://<host>/invite?token=...`. Old builds generated a misspelled
 * `grocceryapp://` scheme; scanning still accepts it (the OS-level deep-link
 * registration never did — that's why shared links from old builds were dead).
 */

export const INVITE_URL_PREFIX = 'groceryapp://invite?token=';
export const LEGACY_INVITE_URL_PREFIX = 'grocceryapp://invite?token=';
/** Registered alongside groceryapp:// so links in the new name also open the app. */
export const PANTRYRUN_INVITE_URL_PREFIX = 'pantryrun://invite?token=';

export const MAX_INVITE_URL_LENGTH = 8192;

/**
 * Parse an invite URL from scanned QR data (or a pasted link).
 * Returns the decoded token payload, or null if not a valid invite URL.
 */
export function parseInviteUrl(data: string): string | null {
  if (typeof data !== 'string') return null;
  const trimmed = data.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_INVITE_URL_LENGTH) return null;
  // Reject ASCII control characters (newlines/NULs inside URLs)
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;

  const decode = (raw: string): string | null => {
    if (!raw) return null;
    try {
      const decoded = decodeURIComponent(raw);
      return decoded.length > 0 ? decoded : null;
    } catch {
      return raw;
    }
  };
  if (trimmed.startsWith(INVITE_URL_PREFIX)) {
    return decode(trimmed.substring(INVITE_URL_PREFIX.length));
  }
  if (trimmed.startsWith(LEGACY_INVITE_URL_PREFIX)) {
    return decode(trimmed.substring(LEGACY_INVITE_URL_PREFIX.length));
  }
  if (trimmed.startsWith(PANTRYRUN_INVITE_URL_PREFIX)) {
    return decode(trimmed.substring(PANTRYRUN_INVITE_URL_PREFIX.length));
  }
  // Also support https:// variants
  const httpsMatch = trimmed.match(/^https:\/\/[^/\s]+\/invite\?token=([^&\s]+)$/);
  if (httpsMatch) {
    return decode(httpsMatch[1]);
  }
  return null;
}

/** The link that opens the app on an invite (also the QR payload). */
export function inviteUrl(token: string): string {
  return `${PANTRYRUN_INVITE_URL_PREFIX}${encodeURIComponent(token)}`;
}

/** Find an invite anywhere in pasted text, e.g. the whole shared message. */
export function findInvite(text: string): string | null {
  const link = text.match(/(?:groc{1,2}eryapp|pantryrun|https):\/\/\S*invite\?token=\S+/);
  return parseInviteUrl(link ? link[0] : text);
}

export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.shiftlogichq.pantryrun';

/**
 * What the share sheet sends. Messaging apps don't make pantryrun:// links
 * tappable, so the message also works pasted whole into Join a family.
 */
export function inviteMessage(url: string): string {
  return [
    'Join my family on PantryRun so we can share grocery lists.',
    `1. Get the app: ${PLAY_STORE_URL}`,
    '2. Copy this whole message.',
    '3. In PantryRun, go to Family, tap Join a family and paste it.',
    "I'll give you our 12 family words to unlock the lists.",
    url,
  ].join('\n\n');
}
