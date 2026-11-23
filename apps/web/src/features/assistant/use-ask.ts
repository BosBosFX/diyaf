import type { AiSuggestionKey } from '@diyaf/shared';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { listBranchParam, useBranchScope } from '../../lib/branch-scope';
import { useAssistantStore, type AskContext } from './store';

/** The ask context of the current UI: the branch scope and the interface language. */
export function useAskContext(): AskContext {
  const { i18n } = useTranslation();
  const scope = useBranchScope();
  // A branch-bound user is locked by the server; "all" and "locked" both send null.
  return { branchId: listBranchParam(scope) ?? null, locale: i18n.language === 'en' ? 'en' : 'ar' };
}

/** `ask(text)`: sends in the current scope/language and opens the panel (insight card, chips). */
export function useAskAssistant() {
  const ctx = useAskContext();
  const { branchId, locale } = ctx;
  return useCallback(
    (question: string, chip?: AiSuggestionKey) => {
      const s = useAssistantStore.getState();
      s.setOpen(true);
      s.ask(question, { branchId, locale }, chip);
    },
    [branchId, locale],
  );
}
