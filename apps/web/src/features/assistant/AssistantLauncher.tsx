import { useTranslation } from 'react-i18next';
import { Logo } from '../../components/Logo';
import { useAiStatus, useCanUseAssistant } from './data';
import { useAssistantStore } from './store';

/**
 * Header button «اسأل ضياف» (brand symbol + label; icon only under 768 px). Hidden for roles
 * without access and when the tenant has the assistant switched off (`tenant_disabled`).
 */
export function AssistantLauncher() {
  const { t } = useTranslation();
  const can = useCanUseAssistant();
  const status = useAiStatus();
  const open = useAssistantStore((s) => s.open);
  const setOpen = useAssistantStore((s) => s.setOpen);
  if (!can || !status.data) return null;
  if (status.data.unavailableReason === 'tenant_disabled') return null;
  return (
    <button
      type="button"
      data-testid="assistant-launcher"
      aria-label={t('assistant.open')}
      aria-expanded={open}
      aria-haspopup="dialog"
      onClick={() => setOpen(!open)}
      className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-2xl border border-line bg-white px-3 font-medium text-primary focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none active:bg-primary-soft md:px-4"
    >
      <Logo size={28} />
      <span className="max-md:hidden">{t('nav.assistant')}</span>
    </button>
  );
}
