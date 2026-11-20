import { useTranslation } from 'react-i18next';
import { useToastStore } from '../../stores/toast-store';

export function Toaster() {
  const { t } = useTranslation();
  const items = useToastStore((s) => s.items);
  const dismiss = useToastStore((s) => s.dismiss);
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4"
    >
      {items.map((i) => (
        <div
          key={i.id}
          className={`pointer-events-auto flex min-h-12 max-w-md items-center gap-3 rounded-2xl px-5 py-2 text-base text-white shadow-lg ${
            i.kind === 'success' ? 'bg-primary' : 'bg-danger'
          }`}
        >
          <span className="flex-1">
            {typeof i.message === 'function'
              ? i.message(t)
              : t(i.message.key, { ...i.message.params })}
          </span>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={() => dismiss(i.id)}
            className="grid size-10 place-items-center rounded-xl text-xl active:bg-white/20"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
