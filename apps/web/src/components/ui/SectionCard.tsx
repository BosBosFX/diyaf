import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';

/** A titled form section: icon on a sand-soft circle, title, one-line description (M15-SPEC C16). */
export function SectionCard({
  icon,
  title,
  description,
  children,
  'data-testid': testId,
}: {
  icon: IconName;
  title: string;
  description: string;
  children: ReactNode;
  'data-testid'?: string;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      data-testid={testId}
      className="rounded-3xl border border-line bg-white p-5 sm:p-6"
    >
      <header className="mb-5 flex items-start gap-3">
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-full bg-sand-soft text-primary"
        >
          <Icon name={icon} className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 id={titleId} className="text-xl font-bold leading-snug text-ink">
            {title}
          </h2>
          <p className="mt-0.5 text-sm leading-relaxed text-ink-soft">{description}</p>
        </div>
      </header>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}
