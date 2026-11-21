import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LangToggle } from '../../components/LangToggle';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/icons';
import { ScrollArea } from '../../components/ui/ScrollArea';
import { useBreakpoint } from '../../lib/breakpoints';
import { useAuthStore } from '../../stores/auth-store';
import { chaptersForRole } from './audience';
import { getIndexSource, listChapters, loadChapter, type GuideLang } from './guide';
import { Markdown } from './Markdown';
import { parseMarkdown, resolveGuideHref } from './markdown';

type Loaded = { slug: string; lang: GuideLang; source: string | null } | null;

/** Public, standalone Help screen (/help, /help/:chapter): works offline, with or without a session. */
export function HelpPage() {
  const { t, i18n } = useTranslation();
  const lang: GuideLang = i18n.language === 'en' ? 'en' : 'ar';
  const { chapter } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const phone = useBreakpoint() === 'phone';
  const role = useAuthStore((s) => s.user?.role);
  const chapters = useMemo(() => listChapters(lang), [lang]);
  const [loaded, setLoaded] = useState<Loaded>(null);

  useEffect(() => {
    if (!chapter) return;
    let alive = true;
    void loadChapter(lang, chapter).then((r) => {
      if (alive) setLoaded({ slug: chapter, lang: r?.lang ?? lang, source: r?.source ?? null });
    });
    return () => {
      alive = false;
    };
  }, [chapter, lang]);

  const current = chapter && loaded?.slug === chapter ? loaded : null;
  const blocks = useMemo(() => {
    if (chapter) return current?.source ? parseMarkdown(current.source) : null;
    return parseMarkdown(getIndexSource(lang));
  }, [chapter, current, lang]);

  // Deep links (#anchor) scroll to the heading once the chapter is rendered.
  useEffect(() => {
    if (!blocks || !location.hash) return;
    let id: string;
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch {
      return; // malformed anchor: ignore instead of crashing the route
    }
    document.getElementById(id)?.scrollIntoView?.();
  }, [blocks, location.hash]);

  const back = () => {
    const from = (location.state as { from?: string } | null)?.from;
    if (from) void navigate(from);
    else if (window.history.length > 1) void navigate(-1);
    else void navigate('/');
  };

  const forYou = chaptersForRole(
    role,
    chapters.map((c) => c.slug),
  );
  const link = (slug: string, title: string) => (
    <li key={slug}>
      <Link
        to={`/help/${slug}`}
        state={location.state}
        aria-current={slug === chapter ? 'page' : undefined}
        className={`flex min-h-12 items-center rounded-2xl px-4 text-base font-medium ${
          slug === chapter ? 'bg-primary text-white' : 'text-ink active:bg-primary-soft'
        }`}
      >
        {title}
      </Link>
    </li>
  );
  const list = (
    <nav aria-label={t('help.chapters')} className="p-3">
      {forYou.length > 0 && (
        <>
          <h2 className="px-4 py-2 text-sm font-bold text-ink-soft">{t('help.forYou')}</h2>
          <ul className="mb-3 space-y-1">
            {forYou.map((s) => link(s, chapters.find((c) => c.slug === s)!.title))}
          </ul>
          <h2 className="px-4 py-2 text-sm font-bold text-ink-soft">{t('help.all')}</h2>
        </>
      )}
      <ul className="space-y-1">{chapters.map((c) => link(c.slug, c.title))}</ul>
    </nav>
  );

  const resolve = (href: string) => resolveGuideHref(href, chapter);
  let body;
  if (chapter && !current) body = <p className="text-ink-soft">{t('app.loading')}</p>;
  else if (chapter && current?.source === null)
    body = (
      <div className="flex flex-col items-start gap-3">
        <p className="text-lg">{t('help.notFound')}</p>
        <Link to="/help" className="font-medium text-primary underline">
          {t('help.backToHelp')}
        </Link>
      </div>
    );
  else if (blocks)
    body = (
      <>
        {current && current.lang !== lang && (
          <p role="note" className="mb-4 rounded-2xl bg-sand-soft px-4 py-3 text-base">
            {t('help.fallbackNotice')}
          </p>
        )}
        {blocks.length === 0 ? (
          <p className="text-ink-soft">{t('help.empty')}</p>
        ) : (
          <Markdown blocks={blocks} resolveHref={resolve} />
        )}
      </>
    );

  const showList = !phone || !chapter;
  const showBody = !phone || !!chapter;
  return (
    <div
      data-testid="help-page"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className="flex h-dvh flex-col bg-ivory"
    >
      <header className="shrink-0 border-b border-line bg-white px-safe pt-safe">
        <div className="flex min-h-14 items-center gap-3 md:min-h-16">
          <Button variant="ghost" onClick={back} className="px-3">
            <Icon name="back" />
            {t('common.back')}
          </Button>
          <h1 className="flex-1 truncate text-xl font-bold text-primary">{t('help.title')}</h1>
          <LangToggle />
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        {showList && (
          <ScrollArea
            className={`border-e border-line bg-white ${phone ? 'flex-1' : 'w-72 shrink-0'}`}
          >
            {list}
          </ScrollArea>
        )}
        {showBody && (
          <ScrollArea
            as="main"
            data-testid="help-content"
            resetKey={`${chapter ?? ''}${lang}`}
            className="flex-1 scroll-pt-4 px-safe py-6 pb-safe"
          >
            <article className="mx-auto max-w-3xl">{body}</article>
          </ScrollArea>
        )}
      </div>
    </div>
  );
}
