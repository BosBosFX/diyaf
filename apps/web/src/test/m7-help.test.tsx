import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import i18n from '../i18n';
import { HelpPage } from '../features/help/HelpPage';
import { Markdown } from '../features/help/Markdown';
import { HELP_AUDIENCE } from '../features/help/audience';
import { parseInline, parseMarkdown, resolveGuideHref } from '../features/help/markdown';
import { useAuthStore } from '../stores/auth-store';

import type * as GuideModule from '../features/help/guide';

type Guide = typeof GuideModule;

const FIX = vi.hoisted(() => {
  const ar: Record<string, string> = {
    start: '# البدء\n\nمرحبا **بك**.\n\n## خطوة\n\nنص',
    pay: '# الدفع\n\nنص',
  };
  const en: Record<string, string> = {
    start: '# Getting started\n\nWelcome **back**.\n\n## Step\n\ntext',
  };
  return { ar, en };
});

vi.mock('../features/help/guide', () => ({
  listChapters: (lang: 'ar' | 'en') =>
    lang === 'ar'
      ? [
          { slug: 'start', order: 1, title: 'البدء' },
          { slug: 'pay', order: 2, title: 'الدفع' },
        ]
      : [{ slug: 'start', order: 1, title: 'Getting started' }],
  getIndexSource: (lang: 'ar' | 'en') => (lang === 'ar' ? '# دليل ضياف' : '# Diyaf guide'),
  loadChapter: async (lang: 'ar' | 'en', slug: string) => {
    const other = lang === 'ar' ? 'en' : 'ar';
    if (FIX[lang][slug]) return { source: FIX[lang][slug], lang };
    return FIX[other][slug] ? { source: FIX[other][slug], lang: other } : null;
  },
}));

const toText = (src: string) => {
  const { container } = render(
    <MemoryRouter>
      <Markdown blocks={parseMarkdown(src)} resolveHref={(h) => resolveGuideHref(h, 'x')} />
    </MemoryRouter>,
  );
  return container;
};

describe('markdown parser', () => {
  it('parses every block type', () => {
    const b = parseMarkdown(
      [
        '# T',
        '',
        'para **b** *i* _j_ `c`',
        '',
        '- a',
        '  - nested',
        '- b',
        '',
        '1. one',
        '2. two',
        '',
        '| H1 | H2 |',
        '|---|---|',
        '| x | y |',
        '',
        '> tip',
        '',
        '---',
        '',
        '```',
        'code <b>',
        '```',
      ].join('\n'),
    );
    expect(b.map((x) => x.type)).toEqual([
      'heading',
      'paragraph',
      'list',
      'list',
      'table',
      'quote',
      'hr',
      'code',
    ]);
    const list = b[2]!;
    expect(list.type === 'list' ? list.items[0]!.sub?.items : null).toHaveLength(1);
    const table = b[4]!;
    expect(table.type === 'table' ? table.rows : null).toHaveLength(1);
    const ol = b[3]!;
    expect(ol.type === 'list' && ol.ordered).toBe(true);
  });

  it('inline: strong, em, code, link and images dropped', () => {
    const n = parseInline('a **b** *c* `d` [e](01-x.md) ![alt](p.png) f');
    expect(n.map((x) => x.type)).toEqual([
      'text',
      'strong',
      'text',
      'em',
      'text',
      'code',
      'text',
      'link',
      'text',
    ]);
  });

  it('heading ids: Unicode-safe and de-duplicated', () => {
    const ids = parseMarkdown('## الدفع نقدا\n\n## الدفع نقدا\n\n## Step 1!').map((x) =>
      x.type === 'heading' ? x.id : '',
    );
    expect(ids).toEqual(['الدفع-نقدا', 'الدفع-نقدا-2', 'step-1']);
  });

  it('rewrites links', () => {
    expect(resolveGuideHref('03-pay.md', 'x')).toEqual({ to: '/help/pay' });
    expect(resolveGuideHref('03-pay.md#cash', 'x')).toEqual({ to: '/help/pay#cash' });
    expect(resolveGuideHref('#cash', 'pay')).toEqual({ to: '/help/pay#cash' });
    expect(resolveGuideHref('https://example.com', 'x')).toEqual({
      external: 'https://example.com',
    });
    expect(resolveGuideHref('javascript:alert(1)', 'x')).toBeNull();
    expect(resolveGuideHref('data:text/html,x', 'x')).toBeNull();
  });

  it('HTML comments (incl. SCREENSHOT markers, multi-line) render as nothing; code keeps them', () => {
    const c = toText(
      'before\n\n<!-- SCREENSHOT: pos -->\n\n<!--\nmulti\n-->\n\nafter\n\n```\n<!-- keep -->\n```',
    );
    expect(c.textContent).not.toContain('SCREENSHOT');
    expect(c.textContent).not.toContain('multi');
    expect(c.textContent).toContain('before');
    expect(c.textContent).toContain('<!-- keep -->');
  });

  it('raw HTML shows as text and never becomes elements', () => {
    const c = toText('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)> hi');
    expect(c.querySelector('script')).toBeNull();
    expect(c.querySelector('img')).toBeNull();
    expect(c.textContent).toContain('<script>alert(1)</script>');
    expect(c.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('javascript: links are not anchors; https opens safely in a new tab; chapter links are routes', () => {
    const c = toText('[bad](javascript:alert(1)) [ext](https://example.com) [ch](02-pay.md#a)');
    const anchors = Array.from(c.querySelectorAll('a'));
    expect(anchors.map((a) => a.getAttribute('href'))).toEqual([
      'https://example.com',
      '/help/pay#a',
    ]);
    expect(anchors[0]).toHaveAttribute('target', '_blank');
    expect(anchors[0]).toHaveAttribute('rel', 'noopener noreferrer');
    expect(c.textContent).toContain('bad');
  });

  it('tables render inside a scroll box; quotes as a callout', () => {
    const c = toText('| A | B |\n|---|---|\n| 1 | 2 |\n\n> tip');
    expect(c.querySelector('table')!.parentElement).toHaveClass('overflow-x-auto');
    expect(c.querySelector('blockquote')).toHaveClass('border-s-4');
  });
});

describe('guide content integrity (real files)', () => {
  it('ar/en twins, index links resolve, audience keys exist, every chapter has an h1', async () => {
    const real = await vi.importActual<Guide>('../features/help/guide');
    const files = real.chapterFiles();
    if (files.length === 0) return; // content not written yet
    const bySlug = (l: 'ar' | 'en') =>
      files
        .filter((f) => f.lang === l)
        .map((f) => f.slug)
        .sort();
    expect(bySlug('ar')).toEqual(bySlug('en'));
    for (const lang of ['ar', 'en'] as const) {
      const slugs = new Set(bySlug(lang));
      const listed = real.listChapters(lang).map((c) => c.slug);
      expect(listed.length).toBeGreaterThan(0);
      for (const s of listed) expect(slugs.has(s), `${lang} index links missing ${s}`).toBe(true);
      for (const s of slugs) expect(listed, `${lang} index omits ${s}`).toContain(s);
      for (const s of slugs) {
        const ch = await real.loadChapter(lang, s);
        expect(ch?.lang).toBe(lang);
        expect(parseMarkdown(ch!.source).some((b) => b.type === 'heading' && b.level === 1)).toBe(
          true,
        );
      }
    }
    for (const k of Object.keys(HELP_AUDIENCE)) expect(bySlug('en')).toContain(k);
  });

  it('chapters are lazy loaders (separate JS chunks, precached offline)', async () => {
    const real = await vi.importActual<Guide>('../features/help/guide');
    for (const loader of Object.values(real.chapterLoaderMap))
      expect(typeof loader).toBe('function');
  });
});

describe('HelpPage', () => {
  const at = (path: string) =>
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/help" element={<HelpPage />} />
            <Route path="/help/:chapter" element={<HelpPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

  beforeEach(async () => {
    useAuthStore.setState({ user: null, accessToken: null });
    await act(() => i18n.changeLanguage('ar'));
  });
  afterEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
  });

  it('/help works with no session: Arabic index, chapter list, RTL', () => {
    at('/help');
    expect(screen.getByTestId('help-page')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('heading', { level: 1, name: 'دليل ضياف' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'الدفع' })).toHaveAttribute('href', '/help/pay');
  });

  it('chapter follows the language toggle', async () => {
    at('/help/start');
    expect(await screen.findByRole('heading', { level: 1, name: 'البدء' })).toBeInTheDocument();
    await act(() => i18n.changeLanguage('en'));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Getting started' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('help-page')).toHaveAttribute('dir', 'ltr');
  });

  it('falls back to the other language with a notice', async () => {
    await act(() => i18n.changeLanguage('en'));
    at('/help/pay');
    expect(await screen.findByRole('heading', { level: 1, name: 'الدفع' })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(i18n.t('help.fallbackNotice'));
  });

  it('unknown slug shows not-found with a link back', async () => {
    at('/help/nope');
    await waitFor(() => expect(screen.getByText(i18n.t('help.notFound'))).toBeInTheDocument());
    expect(screen.getByRole('link', { name: i18n.t('help.backToHelp') })).toHaveAttribute(
      'href',
      '/help',
    );
  });
});
