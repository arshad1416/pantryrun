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
