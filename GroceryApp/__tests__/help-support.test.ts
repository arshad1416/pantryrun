import { buildSupportMailto, SUPPORT_EMAIL, SUPPORT_URL } from '../src/config/support';

const base = { appVersion: '1.2.3', platform: 'android', osVersion: '14', otaTag: 'OTA: default · embedded' };

describe('buildSupportMailto', () => {
  it('uses the support address', () => {
    expect(SUPPORT_EMAIL).toBe('support@pantryrun.app');
    expect(SUPPORT_URL).toBe('https://www.pantryrun.app/support');
    expect(buildSupportMailto(base).startsWith('mailto:support@pantryrun.app?')).toBe(true);
  });

  it('encodes subject and body', () => {
    const url = buildSupportMailto({ ...base, topic: 'Sync & lists' });
    const query = new URLSearchParams(url.split('?')[1]);
    expect(query.get('subject')).toBe('PantryRun help: Sync & lists');
    expect(url).toContain('subject=PantryRun%20help%3A%20Sync%20%26%20lists');
    const body = query.get('body') as string;
    expect(body.startsWith('\n\n')).toBe(true);
    expect(body).toContain('App version: 1.2.3');
    expect(body).toContain('Platform: android 14');
    expect(body).toContain('OTA: default · embedded');
    expect(url).not.toMatch(/ |\n/);
  });

  it('defaults topic to General', () => {
    const q = new URLSearchParams(buildSupportMailto(base).split('?')[1]);
    expect(q.get('subject')).toBe('PantryRun help: General');
    const q2 = new URLSearchParams(buildSupportMailto({ ...base, topic: '  ' }).split('?')[1]);
    expect(q2.get('subject')).toBe('PantryRun help: General');
  });

  it('ignores extra keys such as deviceId', () => {
    const extra = { ...base, deviceId: 'dev-SECRET', familyId: 'fam-SECRET', pairingCode: 'ABC123' } as any;
    const url = buildSupportMailto(extra);
    expect(decodeURIComponent(url)).not.toMatch(/SECRET|ABC123/);
    expect(url).toBe(buildSupportMailto(base));
  });
});
