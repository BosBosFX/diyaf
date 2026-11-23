import {
  formatUsdMicros,
  aiModelDtoSchema,
  aiPlatformSettingsDtoSchema,
  aiProviderDtoSchema,
  aiVerifyResultSchema,
  platformAiConfigSchema,
  platformAiUsageSchema,
  platformTenantAiSchema,
  type CreateAiModelBody,
  type CreateAiProviderBody,
  type PlatformAiUsageQuery,
  type PutTenantAiBody,
  type UpdateAiModelBody,
  type UpdateAiProviderBody,
  type UpdateAiSettingsBody,
} from '@diyaf/shared';
import { platformRequest } from '../../lib/platform-api';

/*
 * Platform console AI endpoints (ARCHITECTURE §21.5). Plain async calls on purpose, never
 * `useMutation`: TanStack keeps mutation variables in its mutation cache, and `setKey` carries a
 * provider API key that must not live in any cache, store or log.
 */
const enc = encodeURIComponent;

export const platformAiKeys = {
  config: ['platform', 'ai', 'config'] as const,
  usage: ['platform', 'ai', 'usage'] as const,
  tenant: (id: string) => ['platform', 'ai', 'tenant', id] as const,
};

export const platformAiApi = {
  config: async () =>
    platformAiConfigSchema.parse(await platformRequest<unknown>('/ai/config')),
  updateSettings: async (body: UpdateAiSettingsBody) =>
    aiPlatformSettingsDtoSchema.parse(
      await platformRequest<unknown>('/ai/settings', { method: 'PATCH', body }),
    ),
  createProvider: async (body: CreateAiProviderBody) =>
    aiProviderDtoSchema.parse(
      await platformRequest<unknown>('/ai/providers', { method: 'POST', body }),
    ),
  updateProvider: async (id: string, body: UpdateAiProviderBody) =>
    aiProviderDtoSchema.parse(
      await platformRequest<unknown>(`/ai/providers/${enc(id)}`, { method: 'PATCH', body }),
    ),
  deleteProvider: (id: string) =>
    platformRequest<void>(`/ai/providers/${enc(id)}`, { method: 'DELETE' }),
  /** The ONLY call that carries a key. Never log or cache its argument. */
  setKey: async (id: string, apiKey: string) =>
    aiProviderDtoSchema.parse(
      await platformRequest<unknown>(`/ai/providers/${enc(id)}/key`, {
        method: 'PUT',
        body: { apiKey },
      }),
    ),
  clearKey: async (id: string) =>
    aiProviderDtoSchema.parse(
      await platformRequest<unknown>(`/ai/providers/${enc(id)}/key`, { method: 'DELETE' }),
    ),
  verify: async (id: string, modelId: string | null) =>
    aiVerifyResultSchema.parse(
      await platformRequest<unknown>(`/ai/providers/${enc(id)}/verify`, {
        method: 'POST',
        body: { modelId },
      }),
    ),
  createModel: async (providerId: string, body: CreateAiModelBody) =>
    aiModelDtoSchema.parse(
      await platformRequest<unknown>(`/ai/providers/${enc(providerId)}/models`, {
        method: 'POST',
        body,
      }),
    ),
  updateModel: async (id: string, body: UpdateAiModelBody) =>
    aiModelDtoSchema.parse(
      await platformRequest<unknown>(`/ai/models/${enc(id)}`, { method: 'PATCH', body }),
    ),
  deleteModel: (id: string) => platformRequest<void>(`/ai/models/${enc(id)}`, { method: 'DELETE' }),
  tenantAi: async (tenantId: string) =>
    platformTenantAiSchema.parse(await platformRequest<unknown>(`/tenants/${enc(tenantId)}/ai`)),
  putTenantAi: async (tenantId: string, body: PutTenantAiBody) =>
    platformTenantAiSchema.parse(
      await platformRequest<unknown>(`/tenants/${enc(tenantId)}/ai`, { method: 'PUT', body }),
    ),
  usage: async (q: PlatformAiUsageQuery) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') u.set(k, String(v));
    return platformAiUsageSchema.parse(await platformRequest<unknown>(`/ai/usage?${u.toString()}`));
  },
};

/** µUSD → the plain decimal a console input shows and `parseUsdToMicros` reads back ('0.4'). */
export function usdInputText(micros: number): string {
  return formatUsdMicros(micros, { decimals: 6 }).replace(/^\$/, '').replace(/,/g, '');
}
