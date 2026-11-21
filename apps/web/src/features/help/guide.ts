/**
 * The user guide (ARCHITECTURE 16.2): docs/guide/<lang>/*.md bundled by Vite. Each chapter is a
 * lazy chunk (precached with the other JS, so Help works offline); the indexes are eager.
 */
export type GuideLang = 'ar' | 'en';

export interface ChapterRef {
  slug: string;
  order: number;
  title: string;
}

// 5 levels up from apps/web/src/features/help/ = repo root.
const chapterLoaders = import.meta.glob<string>('../../../../../docs/guide/*/[0-9][0-9]-*.md', {
  query: '?raw',
  import: 'default',
});
const indexSources = import.meta.glob<string>('../../../../../docs/guide/*/index.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const CHAPTER_PATH = /\/guide\/(ar|en)\/(\d{2})-([a-z0-9-]+)\.md$/;
const INDEX_PATH = /\/guide\/(ar|en)\/index\.md$/;

export const chapterLoaderMap = chapterLoaders;

export function getIndexSource(lang: GuideLang): string {
  for (const [p, src] of Object.entries(indexSources))
    if (INDEX_PATH.exec(p)?.[1] === lang) return src;
  return '';
}

/** Chapters in index.md link order; titles come from the link text. */
export function listChapters(lang: GuideLang): ChapterRef[] {
  const out: ChapterRef[] = [];
  const seen = new Set<string>();
  for (const m of getIndexSource(lang).matchAll(
    /\[([^\]]+)\]\((?:\.\/)?(\d{2})-([a-z0-9-]+)\.md(?:#[^)]*)?\)/g,
  )) {
    const slug = m[3]!;
    if (seen.has(slug)) continue;
    seen.add(slug);
    out.push({ slug, order: Number(m[2]), title: m[1]!.replace(/[*_`]/g, '') });
  }
  return out;
}

function pathFor(lang: GuideLang, slug: string): string | undefined {
  return Object.keys(chapterLoaders).find((p) => {
    const m = CHAPTER_PATH.exec(p);
    return m?.[1] === lang && m[3] === slug;
  });
}

/** Falls back to the other language; null = unknown slug. */
export async function loadChapter(
  lang: GuideLang,
  slug: string,
): Promise<{ source: string; lang: GuideLang } | null> {
  const other: GuideLang = lang === 'ar' ? 'en' : 'ar';
  for (const l of [lang, other]) {
    const p = pathFor(l, slug);
    if (p) return { source: await chapterLoaders[p]!(), lang: l };
  }
  return null;
}

/** All chapter files found, for tests: { lang, slug, file }. */
export function chapterFiles(): { lang: GuideLang; slug: string; path: string }[] {
  return Object.keys(chapterLoaders).flatMap((p) => {
    const m = CHAPTER_PATH.exec(p);
    return m ? [{ lang: m[1] as GuideLang, slug: m[3]!, path: p }] : [];
  });
}
