/**
 * One-Tap Voice Assistant Deep-Link Handler.
 *
 * Handles `pantryrun://link-voice?code=XXXXXX` launched from the relay's
 * `/oauth/authorize` page when a user connects PantryRun in the Alexa app.
 *
 * Keeps the privacy boundary intact: the user always sees one explicit
 * confirmation prompt before the app seals a copy of the family master key
 * with the voice assistant's public key and submits it to `/api/oauth/pair`.
 */

import { getRelayHttpBaseUrl } from '../pricing/relay-client';

export interface VoiceLinkRequest {
  code: string;
}

export type VoiceLinkResult =
  | { ok: true }
  | { ok: false; error: string };

const MAX_LINK_URL_LEN = 1024;
const DEDUPE_WINDOW_MS = 5000;
const PAIRING_CODE_RE = /^[A-Za-z0-9]{6,32}$/;
const ALLOWED_CUSTOM_SCHEMES = new Set(['pantryrun:', 'groceryapp:']);
const ALLOWED_HTTPS_HOSTS = new Set(['pantryrun.app', 'www.pantryrun.app']);

/**
 * Parse a `pantryrun://link-voice?code=XXXXXXXX` deep link.
 * Only accepts trusted PantryRun schemes/hosts and valid 6–32 char alphanumeric codes.
 */
export function parseVoiceLinkDeepLink(url: string): VoiceLinkRequest | null {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_LINK_URL_LEN) {
    return null;
  }
  try {
    const parsed = new URL(url);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();

    let isAllowed = false;
    if (ALLOWED_CUSTOM_SCHEMES.has(protocol)) {
      isAllowed =
        host === 'link-voice' ||
        parsed.pathname === '/link-voice' ||
        parsed.pathname.startsWith('/link-voice/');
    } else if (protocol === 'https:') {
      isAllowed =
        ALLOWED_HTTPS_HOSTS.has(host) &&
        (parsed.pathname === '/link-voice' || parsed.pathname.startsWith('/link-voice/'));
    }
    if (!isAllowed) return null;

    const code = (parsed.searchParams.get('code') ?? '').trim().toUpperCase();
    if (!PAIRING_CODE_RE.test(code)) return null;

    return { code };
  } catch {
    return null;
  }
}

let lastHandledUrl = '';
let lastHandledAt = 0;

/** Prevent duplicate cold-start + event-listener prompts for the same link. */
export function shouldProcessVoiceLinkUrl(url: string, now: number = Date.now()): boolean {
  if (typeof url !== 'string' || !url) return false;
  const safeNow = Number.isFinite(now) ? now : Date.now();
  if (url === lastHandledUrl && safeNow - lastHandledAt >= 0 && safeNow - lastHandledAt < DEDUPE_WINDOW_MS) {
    return false;
  }
  lastHandledUrl = url;
  lastHandledAt = safeNow;
  return true;
}

export function resetVoiceLinkDedupeForTests(): void {
  lastHandledUrl = '';
  lastHandledAt = 0;
}

/**
 * Seal the family's master key with the voice assistant's public key and
 * complete OAuth pairing on the active relay server.
 */
export async function linkVoiceAssistantWithCode(
  code: string,
  relayHttpUrl?: string,
): Promise<VoiceLinkResult> {
  const cleanCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (!PAIRING_CODE_RE.test(cleanCode)) {
    return { ok: false, error: 'Please enter a valid pairing code.' };
  }

  try {
    const { getFamilyId } = await import('../identity/family');
    const familyId = await getFamilyId();
    if (!familyId) {
      return { ok: false, error: 'You must be in a family to link a voice assistant.' };
    }

    const { getMasterKey, encryptMasterKeyWithAssistantPublicKey } = await import('../crypto');
    const masterKey = await getMasterKey();
    if (!masterKey) {
      return { ok: false, error: 'Master key is not available. Please unlock your app first.' };
    }

    // What the assistant adds reaches this phone only while its lists sync.
    const { connectToServer } = await import('../identity/serverConnection');
    if ((await connectToServer()) !== 'connected') {
      return { ok: false, error: "PantryRun couldn't reach the server. Check your internet and try again." };
    }

    const httpUrl = relayHttpUrl || getRelayHttpBaseUrl();
    // ?code= lets the relay hand back the key this pairing session must be
    // sealed to: Home Assistant registers its own key (POST /api/link/start);
    // Alexa sessions get the relay's global assistant key as before.
    const pubKeyRes = await fetch(`${httpUrl}/api/assistant/public-key?code=${encodeURIComponent(cleanCode)}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!pubKeyRes.ok) {
      const msg = `Failed to fetch assistant public key (${pubKeyRes.status})`;
      import('../diagnostics/crash')
        .then(({ reportCrash }) => reportCrash('voice_link', new Error(msg), false))
        .catch(() => {});
      return { ok: false, error: msg };
    }
    const publicKeyPem = await pubKeyRes.text();

    const encryptedMasterKey = await encryptMasterKeyWithAssistantPublicKey(
      masterKey,
      publicKeyPem,
    );

    const pairRes = await fetch(`${httpUrl}/api/oauth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: cleanCode,
        familyId,
        encryptedMasterKey,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!pairRes.ok) {
      const errText = await pairRes.text().catch(() => '');
      const msg = `Pairing failed: ${errText || pairRes.status}`;
      import('../diagnostics/crash')
        .then(({ reportCrash }) => reportCrash('voice_link', new Error(msg), false))
        .catch(() => {});
      return { ok: false, error: msg };
    }

    return { ok: true };
  } catch (err) {
    import('../diagnostics/crash')
      .then(({ reportCrash }) => reportCrash('voice_link', err, false))
      .catch(() => {});
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
