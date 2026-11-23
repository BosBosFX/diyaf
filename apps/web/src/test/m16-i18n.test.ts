import ar from '../i18n/locales/ar.json';
import en from '../i18n/locales/en.json';

const flat = (o: unknown, p = ''): string[] =>
  o && typeof o === 'object'
    ? Object.entries(o).flatMap(([k, v]) => flat(v, p ? `${p}.${k}` : k))
    : [p];

describe('M16 locale parity', () => {
  it.each(['assistant', 'insight', 'platform.ai'])('%s has the same keys in ar and en', (root) => {
    const pick = (d: unknown) =>
      flat(root.split('.').reduce((a, k) => (a as Record<string, unknown>)[k], d)).sort();
    const a = pick(ar);
    expect(a.length).toBeGreaterThan(5);
    expect(pick(en)).toEqual(a);
  });
  it('covers the 10 tools and 13 suggestions', () => {
    expect(Object.keys(ar.assistant.status)).toHaveLength(10);
    expect(Object.keys(ar.assistant.suggestions)).toHaveLength(13);
  });
});
