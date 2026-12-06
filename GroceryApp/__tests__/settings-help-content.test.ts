import { SETTINGS_HELP } from '../src/content/settingsHelp';

const JARGON = ['WebSocket', 'relay', 'enrolled', 'OTA', 'FSA', 'webhook', 'seal'];

describe('SETTINGS_HELP content', () => {
  const entries = Object.entries(SETTINGS_HELP);

  it('has entries', () => {
    expect(entries.length).toBeGreaterThan(20);
  });

  it.each(entries)('%s has a title and a short body', (_key, entry) => {
    expect(entry.title.trim().length).toBeGreaterThan(0);
    expect(entry.body.trim().length).toBeGreaterThan(0);
    expect(entry.body.length).toBeLessThan(220);
  });

  it.each(entries)('%s avoids jargon', (_key, entry) => {
    for (const word of JARGON) {
      expect(entry.body).not.toMatch(new RegExp(`\\b${word}\\b`, 'i'));
    }
  });
});
