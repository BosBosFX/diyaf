import { create } from 'zustand';
import {
  AI_LIMITS,
  ERROR_STATUS,
  newId,
  type AiChart,
  type AiHistoryMessage,
  type AiStreamEvent,
  type AiSuggestionKey,
} from '@diyaf/shared';
import { ApiError } from '../../lib/api-client';
import { queryClient } from '../../lib/query-client';
import { useAuthStore } from '../../stores/auth-store';
import { askStream } from './ask-stream';

/*
 * The assistant conversation (ARCHITECTURE §21.4.5, §21.9): memory only, never Dexie/localStorage,
 * keyed by user id. The server is stateless: each ask sends the last <= 12 plain-text messages
 * since the last scope divider. The ask runs in the store (not in the panel), so the conversation
 * and a running answer survive closing the panel and navigating. A user change drops everything.
 */

export type AssistantState = 'streaming' | 'done' | 'cut' | 'incomplete' | 'error';

export interface UserMessage {
  kind: 'user';
  id: string;
  text: string;
}

export interface AssistantReply {
  kind: 'assistant';
  id: string;
  /** The question this reply answers (used by Retry). */
  question: string;
  text: string;
  charts: AiChart[];
  state: AssistantState;
  /** Latest `status` event while streaming. */
  phase: { phase: 'thinking' | 'tool' | 'writing'; tool: string | null } | null;
  error: ApiError | null;
  followUps: AiSuggestionKey[];
  /** The chip this question came from (kept for Retry), null when typed. */
  chip: AiSuggestionKey | null;
}

/** "Now asking about «Jeddah»": history before it is not sent. branch null = all branches. */
export interface ScopeDivider {
  kind: 'divider';
  id: string;
  branch: { nameAr: string; nameEn: string } | null;
}

export type AssistantMessage = UserMessage | AssistantReply | ScopeDivider;

export interface AskContext {
  branchId: string | null;
  locale: 'ar' | 'en';
}

interface AssistantStore {
  open: boolean;
  messages: AssistantMessage[];
  busy: boolean;
  /** Scope key of the conversation ('all' or a branch id); null until the panel binds it. */
  scopeKey: string | null;
  /** Chip keys used in the current conversation segment (sent as `askedSuggestions`, #194). */
  asked: AiSuggestionKey[];
  setOpen: (open: boolean) => void;
  /** Called by the panel: a scope change starts a new segment (divider) when there is history. */
  bindScope: (key: string, branch: ScopeDivider['branch']) => void;
  ask: (question: string, ctx: AskContext, chip?: AiSuggestionKey) => void;
  stop: () => void;
  retry: (replyId: string, ctx: AskContext) => void;
  newChat: () => void;
  reset: () => void;
}

/** Messages the server sees: after the last divider, finished replies only, <= 12, plain text. */
export function buildHistory(messages: readonly AssistantMessage[]): AiHistoryMessage[] {
  let from = 0;
  messages.forEach((m, i) => {
    if (m.kind === 'divider') from = i + 1;
  });
  const out: AiHistoryMessage[] = [];
  for (const m of messages.slice(from)) {
    if (m.kind === 'user') out.push({ role: 'user', text: m.text.slice(0, AI_LIMITS.historyTextMaxChars) });
    else if (m.kind === 'assistant' && (m.state === 'done' || m.state === 'cut') && m.text.trim()) {
      out.push({ role: 'assistant', text: m.text.slice(0, AI_LIMITS.historyTextMaxChars) });
    }
  }
  return out.slice(-AI_LIMITS.historyMaxMessages);
}

let controller: AbortController | null = null;

function patchReply(
  set: (fn: (s: AssistantStore) => Partial<AssistantStore>) => void,
  id: string,
  patch: (r: AssistantReply) => Partial<AssistantReply>,
) {
  set((s) => ({
    messages: s.messages.map((m) =>
      m.kind === 'assistant' && m.id === id ? { ...m, ...patch(m) } : m,
    ),
  }));
}

function toApiError(e: Extract<AiStreamEvent, { type: 'error' }>['error']): ApiError {
  return new ApiError(
    ERROR_STATUS[e.code] ?? 500,
    e.code,
    e.message,
    e.requestId,
    e.details,
  );
}

export const useAssistantStore = create<AssistantStore>((set, get) => {
  const run = (question: string, ctx: AskContext, chip: AiSuggestionKey | null) => {
    if (chip && !get().asked.includes(chip)) set((s) => ({ asked: [...s.asked, chip] }));
    const history = buildHistory(get().messages);
    const replyId = newId();
    const reply: AssistantReply = {
      kind: 'assistant',
      id: replyId,
      question,
      text: '',
      charts: [],
      state: 'streaming',
      phase: { phase: 'thinking', tool: null },
      error: null,
      followUps: [],
      chip,
    };
    set((s) => ({
      busy: true,
      messages: [...s.messages, { kind: 'user', id: newId(), text: question }, reply],
    }));
    const ctrl = new AbortController();
    controller = ctrl;
    const mine = () => controller === ctrl;

    const onEvent = (ev: AiStreamEvent) => {
      if (!mine()) return;
      switch (ev.type) {
        case 'meta':
          break;
        case 'status':
          patchReply(set, replyId, () => ({ phase: { phase: ev.phase, tool: ev.tool } }));
          break;
        case 'delta':
          patchReply(set, replyId, (r) => ({ text: r.text + ev.text }));
          break;
        case 'chart':
          patchReply(set, replyId, (r) => ({ charts: [...r.charts, ev.chart] }));
          break;
        case 'done':
          patchReply(set, replyId, () => ({
            state: ev.finishReason === 'length' ? 'cut' : 'done',
            phase: null,
            followUps: ev.followUps,
          }));
          break;
        case 'error':
          patchReply(set, replyId, () => ({
            state: 'error',
            phase: null,
            error: toApiError(ev.error),
          }));
          break;
      }
    };

    void askStream(
      {
        id: replyId,
        question,
        history,
        branchId: ctx.branchId,
        locale: ctx.locale,
        askedSuggestions: get().asked,
      },
      { signal: ctrl.signal, onEvent },
    )
      .then((end) => {
        if (!mine()) return;
        if (end === 'incomplete') {
          patchReply(set, replyId, (r) =>
            r.state === 'streaming' ? { state: 'incomplete', phase: null } : {},
          );
        } else if (end === 'aborted') {
          patchReply(set, replyId, (r) =>
            r.state === 'streaming' ? { state: 'cut', phase: null } : {},
          );
        }
      })
      .catch((err: unknown) => {
        if (!mine()) return;
        const error = err instanceof ApiError ? err : new ApiError(0, 'UNKNOWN', 'Unknown error');
        patchReply(set, replyId, () => ({ state: 'error', phase: null, error }));
      })
      .finally(() => {
        if (!mine()) return;
        controller = null;
        set({ busy: false });
        // The allowance moved: refresh the quota chip.
        void queryClient.invalidateQueries({ queryKey: ['ai', 'status'] });
      });
  };

  return {
    open: false,
    messages: [],
    busy: false,
    scopeKey: null,
    asked: [],
    setOpen: (open) => set({ open }),
    bindScope: (key, branch) => {
      const s = get();
      if (s.scopeKey === key) return;
      if (s.scopeKey !== null && s.messages.some((m) => m.kind !== 'divider')) {
        controller?.abort();
        controller = null;
        set({
          busy: false,
          messages: [
            ...s.messages.map((m) =>
              m.kind === 'assistant' && m.state === 'streaming'
                ? { ...m, state: 'cut' as const, phase: null }
                : m,
            ),
            { kind: 'divider', id: newId(), branch },
          ],
          scopeKey: key,
          asked: [],
        });
      } else {
        set({ scopeKey: key });
      }
    },
    ask: (question, ctx, chip) => {
      const q = question.trim().slice(0, AI_LIMITS.questionMaxChars);
      if (!q || get().busy) return;
      run(q, ctx, chip ?? null);
    },
    stop: () => {
      const c = controller;
      if (!c) return;
      c.abort();
      controller = null;
      set((s) => ({
        busy: false,
        messages: s.messages.map((m) =>
          m.kind === 'assistant' && m.state === 'streaming'
            ? { ...m, state: 'cut' as const, phase: null }
            : m,
        ),
      }));
    },
    retry: (replyId, ctx) => {
      const s = get();
      if (s.busy) return;
      const i = s.messages.findIndex((m) => m.kind === 'assistant' && m.id === replyId);
      const reply = s.messages[i];
      if (!reply || reply.kind !== 'assistant') return;
      // Drop the failed reply and the user message right before it, then ask again.
      const prev = s.messages[i - 1];
      const drop = prev?.kind === 'user' ? 2 : 1;
      set({ messages: [...s.messages.slice(0, i - (drop - 1)), ...s.messages.slice(i + 1)] });
      run(reply.question, ctx, reply.chip);
    },
    newChat: () => {
      controller?.abort();
      controller = null;
      set({ messages: [], busy: false, asked: [] });
    },
    reset: () => {
      controller?.abort();
      controller = null;
      set({ messages: [], busy: false, open: false, scopeKey: null, asked: [] });
    },
  };
});

/**
 * A different user (or sign-out) starts clean: the conversation is private to the signed-in user
 * (decision #113, same choke point as the query cache).
 */
export function clearAssistantOnUserChange(): () => void {
  return useAuthStore.subscribe((state, prev) => {
    if (state.user?.id !== prev.user?.id) useAssistantStore.getState().reset();
  });
}

clearAssistantOnUserChange();
