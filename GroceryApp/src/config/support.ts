/**
 * Support contact configuration and mailto builder.
 *
 * The diagnostics block is deliberately limited to non-identifying fields:
 * app version, platform + OS version, and the OTA tag. It must never include
 * device ID, family ID, pairing codes, keys, or list contents.
 */

export const SUPPORT_EMAIL = 'support@pantryrun.app';
export const SUPPORT_URL = 'https://www.pantryrun.app/support';

export interface SupportMailtoInput {
  appVersion: string;
  platform: string;
  osVersion: string;
  otaTag: string;
  topic?: string;
}

export function buildSupportMailto(input: SupportMailtoInput): string {
  // Read only the listed fields so extra keys (e.g. deviceId) are ignored.
  const appVersion = input.appVersion;
  const platform = input.platform;
  const osVersion = input.osVersion;
  const otaTag = input.otaTag;
  const topic = input.topic && input.topic.trim().length > 0 ? input.topic.trim() : 'General';

  const subject = `PantryRun help: ${topic}`;
  const body = [
    '',
    '',
    '--- Diagnostics (please keep) ---',
    `App version: ${appVersion}`,
    `Platform: ${platform} ${osVersion}`,
    `Update: ${otaTag}`,
  ].join('\n');

  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
