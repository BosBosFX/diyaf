import {
  AI_DEFAULTS,
  aiModelDtoSchema,
  aiProviderDtoSchema,
  aiPlatformSettingsDtoSchema,
  aiVerifyResultSchema,
  createAiModelBodySchema,
  createAiProviderBodySchema,
  idParamsSchema,
  newId,
  platformAiConfigSchema,
  platformAiUsageQuerySchema,
  platformAiUsageSchema,
  platformTenantAiSchema,
  putTenantAiBodySchema,
  setAiProviderKeyBodySchema,
  updateAiModelBodySchema,
  updateAiProviderBodySchema,
  updateAiSettingsBodySchema,
  verifyAiProviderBodySchema,
  type AiErrorKindValue,
} from '@diyaf/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { loadAiSettings } from '../../ai/config';
import { encryptApiKey } from '../../ai/key-store';
import { recordProviderHealth } from '../../ai/ledger';
import type { DbOrTx } from '../../db/client';
import { aiModels, aiPlatformSettings, aiProviders, tenantAiConfig } from '../../db/schema';
import { writeAudit } from '../../lib/platform-audit';
import { AppError } from '../../plugins/errors';
import {
  assertLiveModel,
  countOverrides,
  loadModelDto,
  loadPlatformAiConfig,
  loadProviderDto,
  loadTenantAi,
  modelDto,
  settingsDto,
  tenantConfigAudit,
  usageReport,
} from './ai-service';
import { loadLiveTenant } from './tenants-service';

function constraintOf(err: unknown): string {
  let e = err as { constraint?: unknown; cause?: unknown } | undefined;
  for (let i = 0; e && i < 3; i++) {
    if (typeof e.constraint === 'string') return e.constraint;
    e = e.cause as typeof e;
  }
  return '';
}

const versionConflict = (currentVersion: number) =>
  new AppError('VERSION_CONFLICT', 'Version conflict', { currentVersion });

type ProviderRow = typeof aiProviders.$inferSelect;
type ModelRow = typeof aiModels.$inferSelect;

/** Audit snapshots: DTO fields only. Never ciphertext, IV, tag or a key (#176). */
const providerAudit = (p: ProviderRow) => ({
  slug: p.slug,
  name: p.name,
  adapter: p.adapter,
  baseUrl: p.baseUrl,
  isEnabled: p.isEnabled,
});
const modelAudit = (m: ModelRow) => ({
  modelId: m.modelId,
  displayName: m.displayName,
  isEnabled: m.isEnabled,
  prices: {
    inputMicrosPerM: m.inputPriceMicrosPerM,
    cachedInputMicrosPerM: m.cachedInputPriceMicrosPerM,
    outputMicrosPerM: m.outputPriceMicrosPerM,
  },
  maxOutputTokens: m.maxOutputTokens,
  reasoningEffort: m.reasoningEffort,
});

async function lockProvider(tx: DbOrTx, id: string): Promise<ProviderRow> {
  const [p] = await tx
    .select()
    .from(aiProviders)
    .where(and(eq(aiProviders.id, id), isNull(aiProviders.deletedAt)))
    .for('update');
  if (!p) throw new AppError('NOT_FOUND', 'Provider not found');
  return p;
}

async function lockModel(tx: DbOrTx, id: string): Promise<ModelRow> {
  const [m] = await tx
    .select({ m: aiModels })
    .from(aiModels)
    .innerJoin(aiProviders, eq(aiProviders.id, aiModels.providerId))
    .where(and(eq(aiModels.id, id), isNull(aiModels.deletedAt), isNull(aiProviders.deletedAt)))
    .for('update', { of: aiModels });
  if (!m) throw new AppError('NOT_FOUND', 'Model not found');
  return m.m;
}

const defined = <T extends Record<string, unknown>>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Platform console: AI providers, keys, models + prices, defaults, per-tenant config, usage (§21.5, #189). */
const platformAiRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requirePlatformAdmin);
  const adminId = (request: { platform: { adminId: string } | null }) =>
    request.platform?.adminId ?? null;

  // ───────────── config + settings ─────────────
  app.get(
    '/ai/config',
    { schema: { response: { 200: platformAiConfigSchema } } },
    async (request) => {
      const cfg = await loadPlatformAiConfig(app.db, app.ai);
      request.platformAudit = { action: 'ai.config_view' };
      return cfg;
    },
  );

  app.patch(
    '/ai/settings',
    {
      schema: { body: updateAiSettingsBodySchema, response: { 200: aiPlatformSettingsDtoSchema } },
    },
    async (request) => {
      const { version, ...fields } = request.body;
      return app.db.transaction(async (tx) => {
        const before = await loadAiSettings(tx);
        if (before.version !== version) throw versionConflict(before.version);
        if (fields.defaultModelId) await assertLiveModel(tx, fields.defaultModelId);
        const set = defined(fields);
        const [row] = await tx
          .update(aiPlatformSettings)
          .set({
            ...set,
            version: sql`${aiPlatformSettings.version} + 1`,
            updatedAt: new Date(),
            updatedBy: adminId(request),
          })
          .where(and(eq(aiPlatformSettings.id, 1), eq(aiPlatformSettings.version, version)))
          .returning();
        if (!row) throw versionConflict((await loadAiSettings(tx)).version);
        const keys = Object.keys(set);
        const pick = (s: typeof before) =>
          Object.fromEntries(keys.map((k) => [k, (s as Record<string, unknown>)[k]]));
        await writeAudit(tx, request, {
          action: 'ai.settings_update',
          targetType: 'ai_settings',
          before: pick(before),
          after: pick(row),
        });
        return settingsDto(row);
      });
    },
  );

  // ───────────── providers ─────────────
  app.post(
    '/ai/providers',
    { schema: { body: createAiProviderBodySchema, response: { 201: aiProviderDtoSchema } } },
    async (request, reply) => {
      const b = request.body;
      const id = b.id ?? newId();
      if (b.adapter === 'fake' && !app.ai.adapterKinds().includes('fake'))
        throw new AppError('VALIDATION_FAILED', 'Request validation failed', [
          { path: ['adapter'], message: 'adapter_not_available' },
        ]);
      try {
        const dto = await app.db.transaction(async (tx) => {
          const [row] = await tx
            .insert(aiProviders)
            .values({
              id,
              slug: b.slug,
              name: b.name,
              adapter: b.adapter,
              baseUrl: b.baseUrl ?? null,
              isEnabled: b.isEnabled ?? true,
            })
            .returning();
          if (!row) throw new AppError('INTERNAL', 'Insert failed');
          await writeAudit(tx, request, {
            action: 'ai.provider_create',
            targetType: 'ai_provider',
            targetId: id,
            after: providerAudit(row),
          });
          return loadProviderDto(tx, app.ai, id);
        });
        return reply.code(201).send(dto);
      } catch (err) {
        const c = constraintOf(err);
        if (c === 'ai_providers_slug_uq')
          throw new AppError('CONFLICT', 'Record already exists', {
            reason: 'duplicate',
            field: 'slug',
          });
        if (c === 'ai_providers_pkey')
          throw new AppError('CONFLICT', 'Record already exists', { reason: 'id_exists' });
        throw err;
      }
    },
  );

  app.patch(
    '/ai/providers/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateAiProviderBodySchema,
        response: { 200: aiProviderDtoSchema },
      },
    },
    async (request) => {
      const { version, ...fields } = request.body;
      const { id } = request.params;
      return app.db.transaction(async (tx) => {
        const before = await lockProvider(tx, id);
        if (before.version !== version) throw versionConflict(before.version);
        const set = defined(fields);
        // a new base URL must never inherit the stored key (it could be pointed at a host that logs it)
        const urlChanged = fields.baseUrl !== undefined && fields.baseUrl !== before.baseUrl;
        const shred = urlChanged && before.keyCiphertext !== null;
        const [row] = await tx
          .update(aiProviders)
          .set({
            ...set,
            ...(shred
              ? {
                  keyCiphertext: null,
                  keyIv: null,
                  keyAuthTag: null,
                  keyMasterId: null,
                  keyLast4: null,
                  keyFingerprint: null,
                  keySetAt: null,
                  keySetBy: null,
                }
              : {}),
            version: sql`${aiProviders.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(aiProviders.id, id))
          .returning();
        if (!row) throw new AppError('NOT_FOUND', 'Provider not found');
        const keys = Object.keys(set);
        const pick = (p: ProviderRow) =>
          Object.fromEntries(
            keys.map((k) => [k, (providerAudit(p) as Record<string, unknown>)[k]]),
          );
        await writeAudit(tx, request, {
          action: 'ai.provider_update',
          targetType: 'ai_provider',
          targetId: id,
          before: pick(before),
          after: { ...pick(row), ...(shred ? { keyCleared: true } : {}) },
        });
        return loadProviderDto(tx, app.ai, id);
      });
    },
  );

  app.delete(
    '/ai/providers/:id',
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      const { id } = request.params;
      await app.db.transaction(async (tx) => {
        const before = await lockProvider(tx, id);
        const models = await tx
          .select({ id: aiModels.id })
          .from(aiModels)
          .where(and(eq(aiModels.providerId, id), isNull(aiModels.deletedAt)));
        const ids = models.map((m) => m.id);
        const settings = await loadAiSettings(tx);
        const tenants = await countOverrides(tx, ids);
        const defaultModel =
          settings.defaultModelId && ids.includes(settings.defaultModelId) ? 1 : 0;
        if (tenants > 0 || defaultModel > 0)
          throw new AppError('CONFLICT', 'Provider is in use', {
            reason: 'has_dependants',
            dependants: {
              ...(tenants > 0 ? { tenants } : {}),
              ...(defaultModel > 0 ? { defaultModel } : {}),
            },
          });
        const now = new Date();
        if (ids.length > 0)
          await tx
            .update(aiModels)
            .set({ deletedAt: now, updatedAt: now, version: sql`${aiModels.version} + 1` })
            .where(inArray(aiModels.id, ids));
        // crypto-shred: every key column to null in the same transaction
        await tx
          .update(aiProviders)
          .set({
            deletedAt: now,
            updatedAt: now,
            version: sql`${aiProviders.version} + 1`,
            keyCiphertext: null,
            keyIv: null,
            keyAuthTag: null,
            keyMasterId: null,
            keyLast4: null,
            keyFingerprint: null,
            keySetAt: null,
            keySetBy: null,
          })
          .where(eq(aiProviders.id, id));
        await writeAudit(tx, request, {
          action: 'ai.provider_delete',
          targetType: 'ai_provider',
          targetId: id,
          before: { ...providerAudit(before), models: ids.length },
        });
      });
      return reply.code(204).send();
    },
  );

  app.put(
    '/ai/providers/:id/key',
    {
      schema: {
        params: idParamsSchema,
        body: setAiProviderKeyBodySchema,
        response: { 200: aiProviderDtoSchema },
      },
    },
    async (request) => {
      const { id } = request.params;
      return app.db.transaction(async (tx) => {
        const p = await lockProvider(tx, id);
        if (!app.ai.needsKey(p.adapter))
          throw new AppError('VALIDATION_FAILED', 'Request validation failed', [
            { path: ['apiKey'], message: 'key_not_supported' },
          ]);
        if (app.ai.masterKeys.activeId === null)
          throw new AppError('AI_NOT_CONFIGURED', 'No master key is configured', {
            reason: 'master_key_missing',
          });
        const enc = encryptApiKey(app.ai.masterKeys, id, request.body.apiKey);
        const now = new Date();
        await tx
          .update(aiProviders)
          .set({
            ...enc,
            keySetAt: now,
            keySetBy: adminId(request),
            updatedAt: now,
            version: sql`${aiProviders.version} + 1`,
          })
          .where(eq(aiProviders.id, id));
        await writeAudit(tx, request, {
          action: 'ai.provider_key_set',
          targetType: 'ai_provider',
          targetId: id,
          before: {
            keySet: p.keyCiphertext !== null,
            last4: p.keyLast4,
            fingerprint: p.keyFingerprint,
          },
          after: { keySet: true, last4: enc.keyLast4, fingerprint: enc.keyFingerprint },
        });
        return loadProviderDto(tx, app.ai, id);
      });
    },
  );

  app.delete(
    '/ai/providers/:id/key',
    { schema: { params: idParamsSchema, response: { 200: aiProviderDtoSchema } } },
    async (request) => {
      const { id } = request.params;
      return app.db.transaction(async (tx) => {
        const p = await lockProvider(tx, id);
        const now = new Date();
        await tx
          .update(aiProviders)
          .set({
            keyCiphertext: null,
            keyIv: null,
            keyAuthTag: null,
            keyMasterId: null,
            keyLast4: null,
            keyFingerprint: null,
            keySetAt: null,
            keySetBy: null,
            updatedAt: now,
            version: sql`${aiProviders.version} + 1`,
          })
          .where(eq(aiProviders.id, id));
        await writeAudit(tx, request, {
          action: 'ai.provider_key_clear',
          targetType: 'ai_provider',
          targetId: id,
          before: {
            keySet: p.keyCiphertext !== null,
            last4: p.keyLast4,
            fingerprint: p.keyFingerprint,
          },
          after: { keySet: false },
        });
        return loadProviderDto(tx, app.ai, id);
      });
    },
  );

  app.post(
    '/ai/providers/:id/verify',
    {
      schema: {
        params: idParamsSchema,
        body: verifyAiProviderBodySchema,
        response: { 200: aiVerifyResultSchema },
      },
    },
    async (request) => {
      const { id } = request.params;
      const [p] = await app.db
        .select({ id: aiProviders.id })
        .from(aiProviders)
        .where(and(eq(aiProviders.id, id), isNull(aiProviders.deletedAt)))
        .limit(1);
      if (!p) throw new AppError('NOT_FOUND', 'Provider not found');
      let wire: string | null = null;
      if (request.body.modelId) {
        const [m] = await app.db
          .select({ modelId: aiModels.modelId })
          .from(aiModels)
          .where(
            and(
              eq(aiModels.id, request.body.modelId),
              eq(aiModels.providerId, id),
              isNull(aiModels.deletedAt),
            ),
          )
          .limit(1);
        if (!m) throw new AppError('NOT_FOUND', 'Model not found');
        wire = m.modelId;
      }
      const r = await app.ai.gateway.verify({ providerId: id, model: wire });
      const errorKind: AiErrorKindValue | null = r.error?.kind ?? null;
      if (r.ok) await recordProviderHealth(app.db, id, null);
      else if (errorKind && errorKind !== 'not_configured' && errorKind !== 'cancelled')
        await recordProviderHealth(app.db, id, errorKind);
      const result = {
        ok: r.ok,
        errorKind,
        latencyMs: Math.max(0, Math.round(r.latencyMs)),
        checkedAt: new Date().toISOString(),
      };
      await writeAudit(app.db, request, {
        action: 'ai.provider_verify',
        targetType: 'ai_provider',
        targetId: id,
        after: { ok: result.ok, errorKind: result.errorKind, modelId: wire },
      });
      return result;
    },
  );

  // ───────────── models ─────────────
  app.post(
    '/ai/providers/:id/models',
    {
      schema: {
        params: idParamsSchema,
        body: createAiModelBodySchema,
        response: { 201: aiModelDtoSchema },
      },
    },
    async (request, reply) => {
      const { id: providerId } = request.params;
      const b = request.body;
      const id = b.id ?? newId();
      try {
        const dto = await app.db.transaction(async (tx) => {
          await lockProvider(tx, providerId);
          const [row] = await tx
            .insert(aiModels)
            .values({
              id,
              providerId,
              modelId: b.modelId,
              displayName: b.displayName,
              isEnabled: b.isEnabled ?? true,
              inputPriceMicrosPerM: b.prices.inputMicrosPerM,
              cachedInputPriceMicrosPerM: b.prices.cachedInputMicrosPerM,
              outputPriceMicrosPerM: b.prices.outputMicrosPerM,
              maxOutputTokens: b.maxOutputTokens ?? AI_DEFAULTS.maxOutputTokens,
              reasoningEffort: b.reasoningEffort ?? null,
            })
            .returning();
          if (!row) throw new AppError('INTERNAL', 'Insert failed');
          await writeAudit(tx, request, {
            action: 'ai.model_create',
            targetType: 'ai_model',
            targetId: id,
            after: { providerId, ...modelAudit(row) },
          });
          return modelDto(row, (await loadAiSettings(tx)).defaultModelId, 0);
        });
        return reply.code(201).send(dto);
      } catch (err) {
        const c = constraintOf(err);
        if (c === 'ai_models_provider_model_uq')
          throw new AppError('CONFLICT', 'Record already exists', {
            reason: 'duplicate',
            field: 'modelId',
          });
        if (c === 'ai_models_pkey')
          throw new AppError('CONFLICT', 'Record already exists', { reason: 'id_exists' });
        throw err;
      }
    },
  );

  app.patch(
    '/ai/models/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateAiModelBodySchema,
        response: { 200: aiModelDtoSchema },
      },
    },
    async (request) => {
      const { version, prices, ...rest } = request.body;
      const { id } = request.params;
      return app.db.transaction(async (tx) => {
        const before = await lockModel(tx, id);
        if (before.version !== version) throw versionConflict(before.version);
        const set = {
          ...defined(rest),
          ...(prices
            ? {
                inputPriceMicrosPerM: prices.inputMicrosPerM,
                cachedInputPriceMicrosPerM: prices.cachedInputMicrosPerM,
                outputPriceMicrosPerM: prices.outputMicrosPerM,
              }
            : {}),
        };
        const [row] = await tx
          .update(aiModels)
          .set({ ...set, version: sql`${aiModels.version} + 1`, updatedAt: new Date() })
          .where(eq(aiModels.id, id))
          .returning();
        if (!row) throw new AppError('NOT_FOUND', 'Model not found');
        const changed = new Set(
          Object.keys(rest).filter((k) => (rest as Record<string, unknown>)[k] !== undefined),
        );
        if (prices) changed.add('prices');
        const pick = (m: ModelRow) =>
          Object.fromEntries(
            [...changed].map((k) => [k, (modelAudit(m) as Record<string, unknown>)[k]]),
          );
        await writeAudit(tx, request, {
          action: 'ai.model_update',
          targetType: 'ai_model',
          targetId: id,
          before: pick(before),
          after: pick(row),
        });
        return loadModelDto(tx, id);
      });
    },
  );

  app.delete('/ai/models/:id', { schema: { params: idParamsSchema } }, async (request, reply) => {
    const { id } = request.params;
    await app.db.transaction(async (tx) => {
      const before = await lockModel(tx, id);
      const settings = await loadAiSettings(tx);
      const tenants = await countOverrides(tx, [id]);
      const defaultModel = settings.defaultModelId === id ? 1 : 0;
      if (tenants > 0 || defaultModel > 0)
        throw new AppError('CONFLICT', 'Model is in use', {
          reason: 'has_dependants',
          dependants: {
            ...(tenants > 0 ? { tenants } : {}),
            ...(defaultModel > 0 ? { defaultModel } : {}),
          },
        });
      const now = new Date();
      await tx
        .update(aiModels)
        .set({ deletedAt: now, updatedAt: now, version: sql`${aiModels.version} + 1` })
        .where(eq(aiModels.id, id));
      await writeAudit(tx, request, {
        action: 'ai.model_delete',
        targetType: 'ai_model',
        targetId: id,
        before: { providerId: before.providerId, ...modelAudit(before) },
      });
    });
    return reply.code(204).send();
  });

  // ───────────── per tenant ─────────────
  app.get(
    '/tenants/:id/ai',
    { schema: { params: idParamsSchema, response: { 200: platformTenantAiSchema } } },
    async (request) => {
      const { id } = request.params;
      const dto = await loadTenantAi(app.db, app.ai, id);
      request.platformAudit = {
        action: 'tenant.ai_view',
        tenantId: id,
        targetType: 'tenant',
        targetId: id,
      };
      return dto;
    },
  );

  app.put(
    '/tenants/:id/ai',
    {
      schema: {
        params: idParamsSchema,
        body: putTenantAiBodySchema,
        response: { 200: platformTenantAiSchema },
      },
    },
    async (request) => {
      const { id } = request.params;
      const b = request.body;
      try {
        return await app.db.transaction(async (tx) => {
          await loadLiveTenant(tx, id);
          if (b.modelId) await assertLiveModel(tx, b.modelId);
          const [before] = await tx
            .select()
            .from(tenantAiConfig)
            .where(eq(tenantAiConfig.tenantId, id))
            .for('update');
          const values = {
            enabled: b.enabled,
            modelId: b.modelId,
            monthlyCapMicros: b.monthlyCapMicros,
            insightEnabled: b.insightEnabled,
            updatedBy: adminId(request),
          };
          let after: typeof tenantAiConfig.$inferSelect | undefined;
          if (b.version === null) {
            if (before) throw versionConflict(before.version);
            [after] = await tx
              .insert(tenantAiConfig)
              .values({ id: newId(), tenantId: id, ...values })
              .returning();
          } else {
            if (!before) throw new AppError('NOT_FOUND', 'Tenant AI config not found');
            if (before.version !== b.version) throw versionConflict(before.version);
            [after] = await tx
              .update(tenantAiConfig)
              .set({
                ...values,
                version: sql`${tenantAiConfig.version} + 1`,
                updatedAt: new Date(),
              })
              .where(and(eq(tenantAiConfig.id, before.id), eq(tenantAiConfig.version, b.version)))
              .returning();
          }
          if (!after) throw new AppError('INTERNAL', 'Write failed');
          await writeAudit(tx, request, {
            action: 'tenant.ai_update',
            tenantId: id,
            targetType: 'tenant',
            targetId: id,
            before: tenantConfigAudit(before ?? null),
            after: tenantConfigAudit(after),
          });
          return loadTenantAi(tx, app.ai, id);
        });
      } catch (err) {
        if (constraintOf(err) === 'tenant_ai_config_tenant_uq') {
          const [cur] = await app.db
            .select({ v: tenantAiConfig.version })
            .from(tenantAiConfig)
            .where(eq(tenantAiConfig.tenantId, id))
            .limit(1);
          throw versionConflict(cur?.v ?? 1);
        }
        throw err;
      }
    },
  );

  // ───────────── usage ─────────────
  app.get(
    '/ai/usage',
    {
      schema: { querystring: platformAiUsageQuerySchema, response: { 200: platformAiUsageSchema } },
    },
    async (request) => {
      const report = await usageReport(app.db, request.query);
      request.platformAudit = { action: 'ai.usage_view', after: request.query };
      return report;
    },
  );
};

export default platformAiRoutes;
