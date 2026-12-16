import { describe, expect, it } from 'vitest';

import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import tr from '@/messages/tr.json';
import { displayMessages } from '@/lib/i18n/request';

// A catalogue with draft labels, in the shape the real ones had before the translations replaced them.
const SAMPLE = {
  Nav: { home: '[draft] Ana sayfa', account: 'Hesap' },
  Footer: { tagline: '[draft]Ev hizmetleri', nested: { deep: '[draft] Derin', plain: 'Düz' } },
};

describe('displayMessages', () => {
  it('hides only the draft labels and leaves the source marked for the launch gate', () => {
    const raw = JSON.stringify(SAMPLE);
    const text = JSON.stringify(displayMessages(SAMPLE));
    expect(text).not.toContain('[draft]');
    expect(text).toBe(raw.replaceAll('[draft] ', '').replaceAll('[draft]', ''));
    expect(JSON.stringify(SAMPLE)).toBe(raw);
  });

  it.each([
    ['ar', ar],
    ['tr', tr],
    ['en', en],
  ] as const)('leaves the %s catalogue unchanged when it holds no draft label', (_, source) => {
    const raw = JSON.stringify(source);
    const text = JSON.stringify(displayMessages(source));
    expect(text).toBe(raw.replaceAll('[draft] ', '').replaceAll('[draft]', ''));
    expect(JSON.stringify(source)).toBe(raw);
  });
});
