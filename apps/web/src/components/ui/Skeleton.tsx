import { useTranslation } from 'react-i18next';

/** Loading block shaped like its content (DESIGN-SPEC 5.12). Decorative: hidden from AT. */
export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`animate-pulse rounded-2xl bg-line/60 motion-reduce:animate-none ${className}`}
    />
  );
}

/** Skeleton shaped like a stack of form section cards. */
export function FormSkeleton({ cards = 2 }: { cards?: number }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-label={t('app.loading')}
      data-testid="form-skeleton"
      className="flex flex-col gap-6"
    >
      {Array.from({ length: cards }, (_, c) => (
        <div key={c} className="rounded-3xl border border-line bg-white p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-3">
            <Skeleton className="size-10 rounded-full" />
            <div className="flex flex-col gap-2">
              <Skeleton className="h-5 w-40 rounded-lg" />
              <Skeleton className="h-4 w-64 max-w-full rounded-lg" />
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {Array.from({ length: c === 0 ? 4 : 2 }, (_, f) => (
              <div key={f} className="flex flex-col gap-2">
                <Skeleton className="h-4 w-28 rounded-lg" />
                <Skeleton className="h-12 rounded-2xl" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
