import type { QueryClient } from '@tanstack/react-query';
import type { AiModelDto, AiPlatformSettingsDto, AiProviderDto, PlatformAiConfig } from '@diyaf/shared';
import { platformAiKeys } from './ai-api';

/** Cache patches for the console config (providers carry their models, settings carry version). */
function patch(qc: QueryClient, fn: (c: PlatformAiConfig) => PlatformAiConfig) {
  qc.setQueryData<PlatformAiConfig>(platformAiKeys.config, (c) => (c ? fn(c) : c));
}

export function applyProvider(qc: QueryClient, p: AiProviderDto) {
  patch(qc, (c) => ({
    ...c,
    providers: c.providers.some((x) => x.id === p.id)
      ? c.providers.map((x) => (x.id === p.id ? p : x))
      : [...c.providers, p],
  }));
}

export function removeProvider(qc: QueryClient, id: string) {
  patch(qc, (c) => ({ ...c, providers: c.providers.filter((x) => x.id !== id) }));
}

export function applyModel(qc: QueryClient, m: AiModelDto) {
  patch(qc, (c) => ({
    ...c,
    providers: c.providers.map((p) =>
      p.id !== m.providerId
        ? p
        : {
            ...p,
            models: p.models.some((x) => x.id === m.id)
              ? p.models.map((x) => (x.id === m.id ? m : x))
              : [...p.models, m],
          },
    ),
  }));
}

export function removeModel(qc: QueryClient, id: string) {
  patch(qc, (c) => ({
    ...c,
    providers: c.providers.map((p) => ({ ...p, models: p.models.filter((x) => x.id !== id) })),
  }));
}

export function applySettings(qc: QueryClient, s: AiPlatformSettingsDto) {
  patch(qc, (c) => ({ ...c, settings: s }));
}
