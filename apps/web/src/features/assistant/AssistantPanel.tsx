import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  AI_LIMITS,
  AI_SUGGESTIONS,
  type AiStatus,
  type AiSuggestionKey,
  type AiToolName,
} from '@diyaf/shared';
import { Logo } from '../../components/Logo';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Skeleton';
import { assistantErrorMessage, isRetryableAiError } from '../../lib/errors';
import { formatBusinessDate } from '../../lib/format';
import { scopeKey, useBranchScope, useBranches } from '../../lib/branch-scope';
import { AiChartView } from './AiChartView';
import { useAiStatus, useAssistantOnline, useCanUseAssistant } from './data';
import { AnswerText } from './render-text';
import { useAssistantStore, type AssistantReply, type ScopeDivider } from './store';
import { useAskContext } from './use-ask';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** A suggestion is offered when every tool it needs is available to this actor. */
export function suggestionAvailable(key: AiSuggestionKey, tools: readonly AiToolName[]): boolean {
  const s = AI_SUGGESTIONS.find((x) => x.key === key);
  return !!s && s.tools.every((t) => tools.includes(t));
}

/** Keeps the conversation's scope in step with the back-office branch scope (a divider on change). */
function useScopeBinding() {
  const scope = useBranchScope();
  const branches = useBranches().data;
  const bind = useAssistantStore((s) => s.bindScope);
  const key = scopeKey(scope);
  const branch = scope.kind === 'all' ? null : branches?.find((b) => b.id === scope.branchId);
  const known = scope.kind === 'all' || !!branch;
  const nameAr = branch?.nameAr;
  const nameEn = branch?.nameEn;
  useEffect(() => {
    if (!known) return;
    bind(key, nameAr !== undefined && nameEn !== undefined ? { nameAr, nameEn } : null);
  }, [bind, key, known, nameAr, nameEn]);
  return branch ?? null;
}

function useLocalName() {
  const { i18n } = useTranslation();
  return (o: { nameAr: string; nameEn: string }) => (i18n.language === 'en' ? o.nameEn : o.nameAr);
}

function Chip({ keyName, onPick, disabled }: { keyName: AiSuggestionKey; onPick: (text: string, key: AiSuggestionKey) => void; disabled: boolean }) {
  const { t } = useTranslation();
  const text = t(`assistant.suggestions.${keyName}`);
  return (
    <button
      type="button"
      data-testid="assistant-chip"
      disabled={disabled}
      onClick={() => onPick(text, keyName)}
      className="min-h-12 rounded-2xl border border-line bg-white px-4 py-2 text-start text-base text-primary focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none active:bg-primary-soft disabled:cursor-not-allowed disabled:text-ink-soft"
    >
      {text}
    </button>
  );
}

function StatusLine({ reply }: { reply: AssistantReply }) {
  const { t } = useTranslation();
  const p = reply.phase;
  if (!p) return null;
  const text =
    p.phase === 'tool' && p.tool
      ? t(`assistant.status.${p.tool}`, { defaultValue: t('assistant.thinking') })
      : p.phase === 'writing'
        ? t('assistant.writing')
        : t('assistant.thinking');
  return (
    <p
      role="status"
      data-testid="assistant-status"
      className="flex items-center gap-2 text-sm text-ink-soft"
    >
      <span aria-hidden className="flex gap-1">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="size-1.5 rounded-full bg-sand motion-safe:animate-pulse"
            style={{ animationDelay: `${i * 150}ms` }}
          />
        ))}
      </span>
      {text}
    </p>
  );
}

function ReplyBubble({
  reply,
  onRetry,
  canRetry,
}: {
  reply: AssistantReply;
  onRetry: () => void;
  canRetry: boolean;
}) {
  const { t } = useTranslation();
  const retryable =
    reply.state === 'incomplete' || (reply.state === 'error' && isRetryableAiError(reply.error));
  return (
    <div
      data-testid="assistant-reply"
      data-state={reply.state}
      className="me-auto flex w-full max-w-[95%] flex-col gap-2 rounded-3xl border border-line bg-white p-4"
    >
      {reply.state === 'streaming' && <StatusLine reply={reply} />}
      {reply.state === 'streaming' && !reply.text && reply.charts.length === 0 && (
        <div aria-hidden className="flex flex-col gap-2">
          <Skeleton className="h-4 w-3/4 rounded-lg" />
          <Skeleton className="h-4 w-1/2 rounded-lg" />
        </div>
      )}
      {reply.text && <AnswerText text={reply.text} />}
      {reply.charts.map((c) => (
        <AiChartView key={c.id} chart={c} />
      ))}
      {reply.state === 'cut' && (
        <p className="text-sm text-ink-soft" data-testid="mark-cut">
          {t('assistant.cutShort')}
        </p>
      )}
      {reply.state === 'incomplete' && (
        <p className="text-sm text-danger" data-testid="mark-incomplete">
          {t('assistant.incomplete')}
        </p>
      )}
      {reply.state === 'error' && <Alert tone="danger">{assistantErrorMessage(t, reply.error)}</Alert>}
      {retryable && (
        <div>
          <Button variant="outline" disabled={!canRetry} onClick={onRetry} className="max-sm:w-full">
            {t('assistant.retry')}
          </Button>
        </div>
      )}
    </div>
  );
}

function Divider({ d }: { d: ScopeDivider }) {
  const { t } = useTranslation();
  const name = useLocalName();
  return (
    <p
      role="separator"
      data-testid="assistant-divider"
      className="mx-auto rounded-full bg-sand-soft px-4 py-1 text-center text-sm text-ink"
    >
      {t('assistant.scopeChanged', { name: d.branch ? name(d.branch) : t('assistant.scopeAll') })}
    </p>
  );
}

function Composer({
  disabled,
  busy,
  onSend,
  onStop,
}: {
  disabled: boolean;
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const send = () => {
    const q = text.trim();
    if (!q || disabled || busy) return;
    onSend(q);
    setText('');
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };
  const rows = Math.min(5, Math.max(1, text.split('\n').length));
  return (
    <div className="flex items-end gap-2">
      <div className="relative min-w-0 flex-1">
        <textarea
          id="assistant-input"
          data-testid="assistant-input"
          aria-label={t('assistant.placeholder')}
          dir="auto"
          rows={rows}
          maxLength={AI_LIMITS.questionMaxChars}
          disabled={disabled}
          value={text}
          placeholder={t('assistant.placeholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          className="min-h-12 w-full resize-none rounded-2xl border border-line-strong bg-white px-4 py-3 text-lg text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/30 disabled:bg-ivory disabled:text-ink-soft"
        />
        {text.length >= AI_LIMITS.questionMaxChars * 0.8 && (
          <p
            data-testid="assistant-counter"
            className="pointer-events-none absolute -top-5 end-1 text-xs text-ink-soft tabular-nums"
          >
            <span className="sr-only">
              {t('assistant.counter', { count: text.length, max: AI_LIMITS.questionMaxChars })}
            </span>
            <bdi dir="ltr" aria-hidden>
              {text.length}/{AI_LIMITS.questionMaxChars}
            </bdi>
          </p>
        )}
      </div>
      {busy ? (
        <Button variant="outline" onClick={onStop} data-testid="assistant-stop">
          {t('assistant.stop')}
        </Button>
      ) : (
        <Button
          disabled={disabled || text.trim() === ''}
          onClick={send}
          data-testid="assistant-send"
        >
          {t('assistant.send')}
        </Button>
      )}
    </div>
  );
}

function Body({ status }: { status: AiStatus }) {
  const { t } = useTranslation();
  const messages = useAssistantStore((s) => s.messages);
  const busy = useAssistantStore((s) => s.busy);
  const ask = useAssistantStore((s) => s.ask);
  const retry = useAssistantStore((s) => s.retry);
  const ctx = useAskContext();
  const online = useAssistantOnline();
  const reached = status.quota?.state === 'reached';
  const canAsk = online && !reached && !busy;
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const lastReplyId = [...messages].reverse().find((m) => m.kind === 'assistant')?.id;
  const starts = AI_SUGGESTIONS.filter((s) => s.start && suggestionAvailable(s.key, status.tools));

  return (
    <div
      ref={scroller}
      role="log"
      aria-live="polite"
      aria-label={t('assistant.title')}
      data-testid="assistant-log"
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
      }}
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-4"
    >
      {messages.length === 0 ? (
        <div className="flex flex-col items-center gap-4 py-4 text-center">
          <Logo size={56} />
          <p className="text-lg font-bold text-primary">{t('assistant.greeting')}</p>
          <p className="text-ink-soft">{t('assistant.startPrompt')}</p>
          <div className="flex w-full flex-col gap-2" data-testid="assistant-starts">
            {starts.map((s) => (
              <Chip
                key={s.key}
                keyName={s.key}
                disabled={!canAsk}
                onPick={(text, k) => ask(text, ctx, k)}
              />
            ))}
          </div>
        </div>
      ) : (
        messages.map((m) => {
          if (m.kind === 'divider') return <Divider key={m.id} d={m} />;
          if (m.kind === 'user') {
            return (
              <div
                key={m.id}
                data-testid="assistant-user"
                dir="auto"
                className="ms-auto max-w-[85%] rounded-3xl bg-primary px-4 py-3 text-base text-white [overflow-wrap:anywhere]"
              >
                {m.text}
              </div>
            );
          }
          return (
            <div key={m.id} className="flex flex-col gap-2">
              <ReplyBubble
                reply={m}
                canRetry={canAsk}
                onRetry={() => retry(m.id, ctx)}
              />
              {m.id === lastReplyId &&
                (m.state === 'done' || m.state === 'cut') &&
                m.followUps.filter((k) => suggestionAvailable(k, status.tools)).length > 0 && (
                  <div className="flex flex-col gap-2" data-testid="assistant-followups">
                    {m.followUps
                      .filter((k) => suggestionAvailable(k, status.tools))
                      .map((k) => (
                        <Chip
                          key={k}
                          keyName={k}
                          disabled={!canAsk}
                          onPick={(text, k) => ask(text, ctx, k)}
                        />
                      ))}
                  </div>
                )}
            </div>
          );
        })
      )}
    </div>
  );
}

function PanelContent({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const name = useLocalName();
  const status = useAiStatus();
  const branch = useScopeBinding();
  const hasMessages = useAssistantStore((s) => s.messages.length > 0);
  const busy = useAssistantStore((s) => s.busy);
  const ask = useAssistantStore((s) => s.ask);
  const stop = useAssistantStore((s) => s.stop);
  const newChat = useAssistantStore((s) => s.newChat);
  const ctx = useAskContext();
  const online = useAssistantOnline();
  const lang = i18n.language === 'en' ? 'en' : 'ar';
  const s = status.data;
  const reached = s?.quota?.state === 'reached';
  const ready = !!s && s.enabled && s.unavailableReason === null;

  return (
    <>
      <header className="flex shrink-0 items-center gap-2 border-b border-line bg-white px-4 py-3">
        <Logo size={32} />
        <div className="min-w-0 flex-1">
          <h2 id="assistant-title" className="truncate text-lg font-bold text-primary">
            {t('assistant.title')}
          </h2>
          <p className="truncate text-sm text-ink-soft" data-testid="assistant-scope">
            {branch ? t('assistant.scopeBranch', { name: name(branch) }) : t('assistant.scopeAll')}
          </p>
        </div>
        {hasMessages && (
          <Button variant="ghost" onClick={newChat} className="px-3" data-testid="assistant-new">
            {t('assistant.newChat')}
          </Button>
        )}
        <button
          type="button"
          aria-label={t('assistant.close')}
          onClick={onClose}
          data-testid="assistant-close"
          className="grid size-12 shrink-0 place-items-center rounded-2xl text-2xl text-ink-soft focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none active:bg-primary-soft"
        >
          ×
        </button>
      </header>

      {status.isPending ? (
        <div className="flex flex-1 flex-col gap-3 p-4" role="status" aria-label={t('app.loading')}>
          <Skeleton className="h-16" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : !ready ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <Logo size={56} />
          <p data-testid="assistant-unavailable" className="text-lg text-ink">
            {t('assistant.unavailable')}
          </p>
          {status.isError && (
            <Button variant="outline" onClick={() => void status.refetch()}>
              {t('common.retry')}
            </Button>
          )}
        </div>
      ) : (
        <>
          {s.quota && s.quota.state !== 'ok' && (
            <div className="shrink-0 px-4 pt-3" data-testid="assistant-quota">
              <Alert tone="warn">
                {reached
                  ? t('assistant.quotaReached', { date: formatBusinessDate(s.quota.resetsOn, lang) })
                  : t('assistant.quotaWarning')}
              </Alert>
            </div>
          )}
          <Body status={s} />
          <footer className="shrink-0 border-t border-line bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {!online && (
              <p className="mb-2 text-sm text-danger" role="status" data-testid="assistant-offline">
                {t('assistant.offline')}
              </p>
            )}
            <Composer
              disabled={!online || reached}
              busy={busy}
              onSend={(text) => ask(text, ctx)}
              onStop={stop}
            />
            <p className="mt-2 text-xs leading-relaxed text-ink-soft">
              {t('assistant.disclaimer')}{' '}
              <Link to="/help/assistant" className="font-medium text-primary underline">
                {t('assistant.privacy')}
              </Link>
              {s.quota && s.quota.state === 'ok' && s.quota.usedBp > 0 && (
                <span data-testid="assistant-quota-chip" className="ms-2 whitespace-nowrap">
                  · {t('assistant.quotaUsed', { pct: Math.floor(s.quota.usedBp / 100) })}
                </span>
              )}
            </p>
          </footer>
        </>
      )}
    </>
  );
}

/**
 * The assistant panel (ARCHITECTURE §21.9). >= 1024 px: docked at the inline END, 420 px, over the
 * content. Below: a full-height bottom sheet with safe areas. Esc and × close it; Tab stays inside
 * while focus is inside; focus returns to the launcher. The conversation lives in the store, so
 * closing the panel or navigating keeps it. Rendered once by AdminLayout.
 */
export function AssistantPanel() {
  const can = useCanUseAssistant();
  const open = useAssistantStore((s) => s.open);
  const setOpen = useAssistantStore((s) => s.setOpen);
  const status = useAiStatus();
  const panel = useRef<HTMLDivElement>(null);
  // Bound even while closed, so a scope change still starts a new segment of the conversation.
  useScopeBinding();
  const visible = can && open && status.data?.unavailableReason !== 'tenant_disabled';

  useEffect(() => {
    if (!visible) return;
    const opener = document.activeElement as HTMLElement | null;
    const el = panel.current;
    (el?.querySelector<HTMLElement>('#assistant-input') ?? el)?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => {
      const p = panel.current;
      if (!p) return;
      const inside = p.contains(document.activeElement);
      if (e.key === 'Escape' && (inside || document.activeElement === document.body)) {
        setOpen(false);
        return;
      }
      if (e.key !== 'Tab' || !inside) return;
      const items = Array.from(p.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const a = document.activeElement;
      if (e.shiftKey && (a === first || a === p)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && a === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus?.();
    };
  }, [visible, setOpen]);

  return visible ? (
    <div
      ref={panel}
      role="dialog"
      aria-modal="false"
      aria-labelledby="assistant-title"
      tabIndex={-1}
      data-testid="assistant-panel"
      className="fixed z-40 flex flex-col bg-ivory pt-safe pb-safe shadow-xl outline-none max-lg:inset-0 motion-safe:max-lg:animate-[sheet-up_200ms_ease-out] lg:inset-y-0 lg:end-0 lg:w-[420px] lg:rounded-s-3xl lg:border-s lg:border-line"
    >
      <PanelContent onClose={() => setOpen(false)} />
    </div>
  ) : null;
}
