import {
  aiProviderDtoSchema,
  newId,
  platformAiConfigSchema,
  platformAiUsageSchema,
  platformTenantAiSchema,
  type AiProviderDto,
} from '@diyaf/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptApiKey, parseMasterKeys } from '../src/ai/key-store';
import { buildApp } from '../src/app';
import { aiModels, aiProviders, aiUsage, platformAuditLog, tenantAiConfig } from '../src/db/schema';
import { parseEnv } from '../src/env';
import { rotateMasterKey } from '../src/scripts/ai-rotate-master-key';
import { ask, createDemoCtx, TEST_MASTER_KEYS, type DemoCtx } from './ai-helpers';
import { bearer, createTestTenant } from './helpers';
import { api } from './m1-helpers';
import { adminToken } from './m14-helpers';

let c: DemoCtx;
let token = '';
let adminId = '';
const KEY = 'sk-test-ABCDEFGH-1234567890';

const call = (
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
  tok = token,
  app: FastifyInstance = c.app,
) =>
  app.inject({
    method,
    url: `${api}/platform${url}`,
    headers: bearer(tok),
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
const auditCount = async (action?: string) =>
  Number(
    (
      (
        await c.db.execute(
          action
            ? sql`select count(*) as n from platform_audit_log where action = ${action}`
            : sql`select count(*) as n from platform_audit_log`,
        )
      ).rows[0] as { n: string }
    ).n,
  );
const providers = async () =>
  platformAiConfigSchema.parse((await call('GET', '/ai/config')).json()).providers;
const provider = async (slug: string): Promise<AiProviderDto> => {
  const p = (await providers()).find((x) => x.slug === slug);
  if (!p) throw new Error(`no provider ${slug}`);
  return p;
};

beforeAll(async () => {
  c = await createDemoCtx('aiplat');
  const a = await adminToken(c.app, c.db);
  token = a.token;
  adminId = a.id;
}, 300_000);
afterAll(async () => {
  await c.close();
});

describe('config and auth', () => {
  it('GET /platform/ai/config: settings, providers with models, master key state; one audit row; tenant tokens get 401', async () => {
    const before = await auditCount('ai.config_view');
    const res = await call('GET', '/ai/config');
    expect(res.statusCode).toBe(200);
    const cfg = platformAiConfigSchema.parse(res.json());
    expect(cfg.providers.map((p) => p.slug).sort()).toEqual(['fake', 'openai']);
    const openai = cfg.providers.find((p) => p.slug === 'openai');
    expect(openai?.models.map((m) => m.modelId).sort()).toEqual([
      'gpt-6-luna',
      'gpt-6.2-astra',
      'gpt-6.2-sol',
    ]);
    const sol = openai?.models.find((m) => m.modelId === 'gpt-6.2-sol');
    expect(sol).toMatchObject({
      isDefault: true,
      prices: {
        inputMicrosPerM: 2_000_000,
        cachedInputMicrosPerM: 100_000,
        outputMicrosPerM: 10_000_000,
      },
      reasoningEffort: 'low',
      maxOutputTokens: 1200,
    });
    expect(cfg.settings).toMatchObject({
      defaultMonthlyCapMicros: 5_000_000,
      warnThresholdBp: 8000,
      newTenantsEnabled: false,
      defaultInsightEnabled: true,
    });
    expect(cfg.masterKey).toEqual({ configured: true, activeKeyId: 't1' });
    expect(cfg.operatorEnabled).toBe(true);
    expect(cfg.adapters.sort()).toEqual(['fake', 'openai']);
    expect(await auditCount('ai.config_view')).toBe(before + 1);
    const fake = cfg.providers.find((p) => p.slug === 'fake');
    expect(fake).toMatchObject({ needsKey: false, key: { set: false, masterKeyAvailable: true } });

    const owner = await c.app.inject({
      method: 'GET',
      url: `${api}/platform/ai/config`,
      headers: bearer(c.tokens.owner),
    });
    expect(owner.statusCode).toBe(401);
    expect(
      (await c.app.inject({ method: 'GET', url: `${api}/platform/ai/config` })).statusCode,
    ).toBe(401);
  });
});

describe('provider keys are write-only', () => {
  it('PUT key: DTO shows last4 + fingerprint only; the key and its ciphertext appear in no response, audit row or later read', async () => {
    const openai = await provider('openai');
    const res = await call('PUT', `/ai/providers/${openai.id}/key`, { apiKey: KEY });
    expect(res.statusCode, res.body).toBe(200);
    const dto = aiProviderDtoSchema.parse(res.json());
    expect(dto.key).toMatchObject({ set: true, last4: '7890', masterKeyAvailable: true });
    expect(dto.key.fingerprint).toMatch(/^[0-9a-f]{12}$/);
    expect(dto.version).toBe(openai.version + 1);

    const [row] = await c.db.select().from(aiProviders).where(eq(aiProviders.id, openai.id));
    expect(row).toMatchObject({ keyMasterId: 't1', keyLast4: '7890' });
    expect(row?.keyCiphertext).not.toContain('sk-');
    const secrets = [KEY, row?.keyCiphertext ?? '#', row?.keyIv ?? '#', row?.keyAuthTag ?? '#'];
    const reads = [
      res.body,
      (await call('GET', '/ai/config')).body,
      (await call('GET', '/tenants/' + c.tenantId + '/ai')).body,
    ];
    const audits = JSON.stringify(
      (await c.db.select().from(platformAuditLog)).map((a) => [a.before, a.after, a.action]),
    );
    for (const text of [...reads, audits]) for (const s of secrets) expect(text).not.toContain(s);
    const keyAudit = (
      await c.db
        .select()
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, 'ai.provider_key_set'))
    )[0];
    expect(keyAudit).toMatchObject({
      actorAdminId: adminId,
      targetType: 'ai_provider',
      targetId: openai.id,
    });
    expect(keyAudit?.after).toEqual({
      keySet: true,
      last4: '7890',
      fingerprint: dto.key.fingerprint,
    });
    expect(JSON.stringify(res.json())).not.toMatch(/ciphertext|keyIv|authTag|apiKey/i);
  });

  it('the stored key decrypts only for its own provider row (AAD) and under its master key', async () => {
    const [openai] = await c.db.select().from(aiProviders).where(eq(aiProviders.slug, 'openai'));
    const [fake] = await c.db.select().from(aiProviders).where(eq(aiProviders.slug, 'fake'));
    if (!openai || !fake) throw new Error('providers');
    expect(decryptApiKey(c.app.ai.masterKeys, openai.id, openai)).toBe(KEY);
    // the ciphertext copied to another row fails to authenticate
    expect(() => decryptApiKey(c.app.ai.masterKeys, fake.id, openai)).toThrow();
    // an unloaded master key → null, never a throw
    expect(
      decryptApiKey(
        parseMasterKeys(`t9:${Buffer.alloc(32, 9).toString('base64')}`, 't9'),
        openai.id,
        openai,
      ),
    ).toBeNull();
    // a different master key with the same id fails
    expect(() =>
      decryptApiKey(
        parseMasterKeys(`t1:${Buffer.alloc(32, 3).toString('base64')}`, 't1'),
        openai.id,
        openai,
      ),
    ).toThrow();
  });

  it('an unknown master id: masterKeyAvailable false and the tenant is "no_key"', async () => {
    const openai = await provider('openai');
    await c.db.update(aiProviders).set({ keyMasterId: 'zz' }).where(eq(aiProviders.id, openai.id));
    expect((await provider('openai')).key).toMatchObject({ set: true, masterKeyAvailable: false });
    const sol = openai.models.find((m) => m.modelId === 'gpt-6.2-sol');
    const t = await createTestTenant(c.db, 'NoKey');
    const put = await call('PUT', `/tenants/${t.tenantId}/ai`, {
      version: null,
      enabled: true,
      modelId: sol?.id,
      monthlyCapMicros: null,
      insightEnabled: true,
    });
    expect(platformTenantAiSchema.parse(put.json()).effective).toMatchObject({
      ready: false,
      notReadyReason: 'no_key',
    });
    await c.db.update(aiProviders).set({ keyMasterId: 't1' }).where(eq(aiProviders.id, openai.id));
    expect(
      platformTenantAiSchema.parse((await call('GET', `/tenants/${t.tenantId}/ai`)).json())
        .effective,
    ).toMatchObject({ ready: true, notReadyReason: null });
  });

  it('rotation re-encrypts under the new active master key; decryption still works; one cli audit row', async () => {
    const t2 = `t2:${Buffer.alloc(32, 5).toString('base64')}`;
    const env2 = parseEnv({
      ...process.env,
      DATABASE_URL: c.env.DATABASE_URL,
      UPLOAD_DIR: c.env.UPLOAD_DIR,
      AI_MASTER_KEYS: `${TEST_MASTER_KEYS},${t2}`,
      AI_MASTER_KEY_ACTIVE: 't2',
    });
    const before = await auditCount('ai.master_key_rotate');
    const r = await rotateMasterKey(c.db, env2);
    expect(r).toEqual({ rotated: 1, skipped: 0, failed: [], to: 't2' });
    const [row] = await c.db.select().from(aiProviders).where(eq(aiProviders.slug, 'openai'));
    expect(row?.keyMasterId).toBe('t2');
    const master2 = parseMasterKeys(env2.AI_MASTER_KEYS, env2.AI_MASTER_KEY_ACTIVE);
    expect(decryptApiKey(master2, row?.id ?? '', row!)).toBe(KEY);
    const audit = (
      await c.db
        .select()
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, 'ai.master_key_rotate'))
    )[0];
    expect(await auditCount('ai.master_key_rotate')).toBe(before + 1);
    expect(audit).toMatchObject({
      actorEmail: 'cli',
      actorAdminId: null,
      after: { providers: 1, to: 't2' },
    });
    expect(JSON.stringify(audit)).not.toContain(KEY);
    expect(await rotateMasterKey(c.db, env2)).toEqual({
      rotated: 0,
      skipped: 0,
      failed: [],
      to: 't2',
    });
    // the running app (only t1 loaded) now reports the key as unavailable until t2 is configured
    expect((await provider('openai')).key.masterKeyAvailable).toBe(false);
    // rotate back so the rest of the file keeps working with t1 (t2 is loaded here as the old id)
    const back = parseEnv({
      ...process.env,
      DATABASE_URL: c.env.DATABASE_URL,
      UPLOAD_DIR: c.env.UPLOAD_DIR,
      AI_MASTER_KEYS: `${TEST_MASTER_KEYS},${t2}`,
      AI_MASTER_KEY_ACTIVE: 't1',
    });
    expect((await rotateMasterKey(c.db, back)).rotated).toBe(1);
    expect((await provider('openai')).key.masterKeyAvailable).toBe(true);
  });

  it('no master key configured → 503 AI_NOT_CONFIGURED master_key_missing; the fake provider refuses keys; clear key works', async () => {
    const env0 = parseEnv({
      ...process.env,
      DATABASE_URL: c.env.DATABASE_URL,
      UPLOAD_DIR: c.env.UPLOAD_DIR,
      AI_MASTER_KEYS: '',
      AI_MASTER_KEY_ACTIVE: '',
    });
    const app0 = await buildApp({ env: env0, db: c.db, logger: false });
    await app0.ready();
    try {
      const openai = await provider('openai');
      const res = await call('PUT', `/ai/providers/${openai.id}/key`, { apiKey: KEY }, token, app0);
      expect(res.statusCode).toBe(503);
      expect(res.json().error).toMatchObject({
        code: 'AI_NOT_CONFIGURED',
        details: { reason: 'master_key_missing' },
      });
      const cfg = platformAiConfigSchema.parse(
        (await call('GET', '/ai/config', undefined, token, app0)).json(),
      );
      expect(cfg.masterKey).toEqual({ configured: false, activeKeyId: null });
    } finally {
      await app0.close();
    }
    const fake = await provider('fake');
    const res = await call('PUT', `/ai/providers/${fake.id}/key`, { apiKey: KEY });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toEqual([{ path: ['apiKey'], message: 'key_not_supported' }]);
    expect(
      (await call('PUT', `/ai/providers/${fake.id}/key`, { apiKey: 'short' })).statusCode,
    ).toBe(400);
    expect((await call('PUT', `/ai/providers/${newId()}/key`, { apiKey: KEY })).statusCode).toBe(
      404,
    );
  });

  it('DELETE key clears every key column; deleting a provider crypto-shreds and soft-deletes its models', async () => {
    const created = await call('POST', '/ai/providers', {
      slug: 'acme',
      name: 'Acme',
      adapter: 'openai',
      baseUrl: 'https://llm.acme.test/v1',
    });
    expect(created.statusCode).toBe(201);
    const p = aiProviderDtoSchema.parse(created.json());
    await call('POST', `/ai/providers/${p.id}/models`, {
      modelId: 'acme-1',
      displayName: 'Acme 1',
      prices: { inputMicrosPerM: 1, cachedInputMicrosPerM: 1, outputMicrosPerM: 1 },
    });
    await call('PUT', `/ai/providers/${p.id}/key`, { apiKey: KEY });
    const cleared = aiProviderDtoSchema.parse(
      (await call('DELETE', `/ai/providers/${p.id}/key`)).json(),
    );
    expect(cleared.key).toEqual({
      set: false,
      last4: null,
      fingerprint: null,
      setAt: null,
      masterKeyAvailable: true,
    });
    await call('PUT', `/ai/providers/${p.id}/key`, { apiKey: KEY });
    expect((await call('DELETE', `/ai/providers/${p.id}`)).statusCode).toBe(204);
    const [row] = await c.db.select().from(aiProviders).where(eq(aiProviders.id, p.id));
    expect(row?.deletedAt).not.toBeNull();
    expect([
      row?.keyCiphertext,
      row?.keyIv,
      row?.keyAuthTag,
      row?.keyMasterId,
      row?.keyLast4,
      row?.keyFingerprint,
      row?.keySetAt,
      row?.keySetBy,
    ]).toEqual(Array(8).fill(null));
    expect(
      (await c.db.select().from(aiModels).where(eq(aiModels.providerId, p.id))).every(
        (m) => m.deletedAt !== null,
      ),
    ).toBe(true);
    expect((await providers()).some((x) => x.slug === 'acme')).toBe(false);
    expect((await call('DELETE', `/ai/providers/${p.id}`)).statusCode).toBe(404);
  });
});

describe('providers, models, settings', () => {
  it('provider create/update validation, duplicates, version conflicts; every write adds exactly one audit row', async () => {
    const total = await auditCount();
    const bad = await call('POST', '/ai/providers', {
      slug: 'Bad Slug',
      name: 'x',
      adapter: 'openai',
    });
    expect(bad.statusCode).toBe(400);
    expect(
      (
        await call('POST', '/ai/providers', {
          slug: 'p-http',
          name: 'x',
          adapter: 'openai',
          baseUrl: 'http://insecure.test',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call('POST', '/ai/providers', {
          slug: 'p-cred',
          name: 'x',
          adapter: 'openai',
          baseUrl: 'https://user:pw@evil.test',
        })
      ).statusCode,
    ).toBe(400);
    expect(await auditCount()).toBe(total + 0);
    const id = newId();
    const ok = await call('POST', '/ai/providers', {
      id,
      slug: 'p-one',
      name: 'P One',
      adapter: 'openai',
    });
    expect(ok.statusCode).toBe(201);
    expect(await auditCount()).toBe(total + 1);
    const dup = await call('POST', '/ai/providers', {
      slug: 'p-one',
      name: 'P Two',
      adapter: 'openai',
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.details).toEqual({ reason: 'duplicate', field: 'slug' });
    expect(
      (
        await call('POST', '/ai/providers', { id, slug: 'p-three', name: 'x', adapter: 'openai' })
      ).json().error.details,
    ).toEqual({ reason: 'id_exists' });
    const dto = aiProviderDtoSchema.parse(ok.json());
    const upd = await call('PATCH', `/ai/providers/${id}`, {
      version: dto.version,
      name: 'Renamed',
      isEnabled: false,
    });
    expect(aiProviderDtoSchema.parse(upd.json())).toMatchObject({
      name: 'Renamed',
      isEnabled: false,
      version: dto.version + 1,
    });
    const stale = await call('PATCH', `/ai/providers/${id}`, {
      version: dto.version,
      name: 'Again',
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { currentVersion: dto.version + 1 },
    });
    // slug and adapter are immutable: unknown keys are not part of the body schema
    const audit = (
      await c.db
        .select()
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, 'ai.provider_update'))
    )[0];
    expect(audit).toMatchObject({
      before: { name: 'P One', isEnabled: true },
      after: { name: 'Renamed', isEnabled: false },
    });
    expect((await call('DELETE', `/ai/providers/${id}`)).statusCode).toBe(204);
  });

  it('models: create, duplicate wire id, price edit audit (before/after), version conflict, has_dependants', async () => {
    const openai = await provider('openai');
    const body = {
      modelId: 'gpt-test',
      displayName: 'GPT Test',
      prices: {
        inputMicrosPerM: 3_000_000,
        cachedInputMicrosPerM: 300_000,
        outputMicrosPerM: 12_000_000,
      },
      maxOutputTokens: 800,
      reasoningEffort: 'medium',
    };
    const created = await call('POST', `/ai/providers/${openai.id}/models`, body);
    expect(created.statusCode).toBe(201);
    const m = created.json() as {
      id: string;
      version: number;
      prices: unknown;
      reasoningEffort: string;
      maxOutputTokens: number;
    };
    expect(m).toMatchObject({
      prices: body.prices,
      reasoningEffort: 'medium',
      maxOutputTokens: 800,
    });
    const dup = await call('POST', `/ai/providers/${openai.id}/models`, body);
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.details).toEqual({ reason: 'duplicate', field: 'modelId' });
    expect((await call('POST', `/ai/providers/${newId()}/models`, body)).statusCode).toBe(404);
    expect(
      (await call('POST', `/ai/providers/${openai.id}/models`, { ...body, modelId: 'bad id!' }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await call('POST', `/ai/providers/${openai.id}/models`, {
          ...body,
          modelId: 'neg',
          prices: { ...body.prices, inputMicrosPerM: -1 },
        })
      ).statusCode,
    ).toBe(400);

    const upd = await call('PATCH', `/ai/models/${m.id}`, {
      version: m.version,
      prices: { ...body.prices, outputMicrosPerM: 15_000_000 },
      isEnabled: false,
    });
    expect(upd.statusCode, upd.body).toBe(200);
    const a = (
      await c.db
        .select()
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, 'ai.model_update'))
    )[0];
    expect((a?.before as { prices: { outputMicrosPerM: number } }).prices.outputMicrosPerM).toBe(
      12_000_000,
    );
    expect((a?.after as { prices: { outputMicrosPerM: number } }).prices.outputMicrosPerM).toBe(
      15_000_000,
    );
    const stale = await call('PATCH', `/ai/models/${m.id}`, {
      version: m.version,
      displayName: 'x',
    });
    expect(stale.json().error.code).toBe('VERSION_CONFLICT');

    const sol = openai.models.find((x) => x.modelId === 'gpt-6.2-sol');
    const refused = await call('DELETE', `/ai/models/${sol?.id}`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.details).toMatchObject({
      reason: 'has_dependants',
      dependants: { defaultModel: 1 },
    });
    const refusedProvider = await call('DELETE', `/ai/providers/${openai.id}`);
    expect(refusedProvider.json().error.details).toMatchObject({
      reason: 'has_dependants',
      dependants: { defaultModel: 1 },
    });
    expect((await call('DELETE', `/ai/models/${m.id}`)).statusCode).toBe(204);
    expect((await call('DELETE', `/ai/models/${m.id}`)).statusCode).toBe(404);
  });

  it('a model used by a tenant override cannot be deleted', async () => {
    const fake = await provider('fake');
    const fakeModel = fake.models[0];
    expect(fakeModel?.tenantOverrides).toBeGreaterThanOrEqual(1);
    const res = await call('DELETE', `/ai/models/${fakeModel?.id}`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.dependants.tenants).toBeGreaterThanOrEqual(1);
  });

  it('settings: PATCH with version, unknown model 404, conflict, audit before/after', async () => {
    const cfg = platformAiConfigSchema.parse((await call('GET', '/ai/config')).json());
    const v = cfg.settings.version;
    const ok = await call('PATCH', '/ai/settings', {
      version: v,
      defaultMonthlyCapMicros: 7_500_000,
      newTenantsEnabled: true,
      warnThresholdBp: 9000,
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({
      defaultMonthlyCapMicros: 7_500_000,
      newTenantsEnabled: true,
      warnThresholdBp: 9000,
      version: v + 1,
    });
    expect(
      (await call('PATCH', '/ai/settings', { version: v, newTenantsEnabled: false })).json().error
        .code,
    ).toBe('VERSION_CONFLICT');
    expect(
      (await call('PATCH', '/ai/settings', { version: v + 1, defaultModelId: newId() })).statusCode,
    ).toBe(404);
    const audit = (
      await c.db
        .select()
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, 'ai.settings_update'))
    )[0];
    expect(audit).toMatchObject({
      targetType: 'ai_settings',
      before: {
        defaultMonthlyCapMicros: 5_000_000,
        newTenantsEnabled: false,
        warnThresholdBp: 8000,
      },
      after: { defaultMonthlyCapMicros: 7_500_000, newTenantsEnabled: true, warnThresholdBp: 9000 },
    });
    // a tenant without its own row now follows newTenantsEnabled
    const t = await createTestTenant(c.db, 'Follow');
    expect(
      platformTenantAiSchema.parse((await call('GET', `/tenants/${t.tenantId}/ai`)).json())
        .effective,
    ).toMatchObject({ enabled: true, monthlyCapMicros: 7_500_000 });
    expect(
      (
        await call('PATCH', '/ai/settings', {
          version: v + 1,
          defaultMonthlyCapMicros: 5_000_000,
          newTenantsEnabled: false,
          warnThresholdBp: 8000,
        })
      ).statusCode,
    ).toBe(200);
  });
});

describe('verify', () => {
  it('fake provider verifies ok; OpenAI without a key is not_configured; a model of another provider is 404; health is updated', async () => {
    const fake = await provider('fake');
    const ok = await call('POST', `/ai/providers/${fake.id}/verify`, { modelId: null });
    expect(ok.json()).toMatchObject({ ok: true, errorKind: null });
    expect((await provider('fake')).health.lastSuccessAt).not.toBeNull();
    const openai = await provider('openai');
    await c.db
      .update(aiProviders)
      .set({
        keyCiphertext: null,
        keyIv: null,
        keyAuthTag: null,
        keyMasterId: null,
        keyLast4: null,
        keyFingerprint: null,
        keySetAt: null,
      })
      .where(eq(aiProviders.id, openai.id));
    const noKey = await call('POST', `/ai/providers/${openai.id}/verify`, { modelId: null });
    expect(noKey.json()).toMatchObject({ ok: false, errorKind: 'not_configured' });
    const other = await call('POST', `/ai/providers/${fake.id}/verify`, {
      modelId: openai.models[0]?.id,
    });
    expect(other.statusCode).toBe(404);
    expect(
      (await call('POST', `/ai/providers/${newId()}/verify`, { modelId: null })).statusCode,
    ).toBe(404);
    const before = await auditCount('ai.provider_verify');
    await call('POST', `/ai/providers/${fake.id}/verify`, { modelId: fake.models[0]?.id });
    expect(await auditCount('ai.provider_verify')).toBe(before + 1);
    expect(
      await c.db
        .select()
        .from(aiUsage)
        .where(sql`kind = 'verify'`)
        .catch(() => []),
    ).toEqual([]);
  });
});

describe('per-tenant AI config', () => {
  it('upsert with versions; unknown model 404; effective state and month figures; one audit row each', async () => {
    const t = await createTestTenant(c.db, 'Cfg');
    const fake = await provider('fake');
    const fakeId = fake.models[0]?.id;
    const url = `/tenants/${t.tenantId}/ai`;
    const view = platformTenantAiSchema.parse((await call('GET', url)).json());
    expect(view.config).toBeNull();
    expect(view.effective).toMatchObject({ enabled: false });
    expect(view.month).toMatchObject({ requests: 0, costMicros: 0, usedBp: 0, state: 'ok' });
    expect((await call('GET', `/tenants/${newId()}/ai`)).statusCode).toBe(404);

    const body = {
      version: null,
      enabled: true,
      modelId: fakeId,
      monthlyCapMicros: 123_000,
      insightEnabled: false,
    };
    const before = await auditCount('tenant.ai_update');
    const put = platformTenantAiSchema.parse((await call('PUT', url, body)).json());
    expect(put.config).toMatchObject({
      enabled: true,
      modelId: fakeId,
      monthlyCapMicros: 123_000,
      insightEnabled: false,
      version: 1,
    });
    expect(put.effective).toMatchObject({
      enabled: true,
      insightEnabled: false,
      monthlyCapMicros: 123_000,
      ready: true,
    });
    expect(put.effective.model).toMatchObject({ modelId: 'fake-1', providerName: 'Demo (fake)' });
    expect(await auditCount('tenant.ai_update')).toBe(before + 1);
    expect((await call('PUT', url, body)).json().error).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { currentVersion: 1 },
    });
    expect((await call('PUT', url, { ...body, version: 1, modelId: newId() })).statusCode).toBe(
      404,
    );
    const upd = platformTenantAiSchema.parse(
      (
        await call('PUT', url, { ...body, version: 1, monthlyCapMicros: null, modelId: null })
      ).json(),
    );
    expect(upd.config).toMatchObject({ version: 2, monthlyCapMicros: null, modelId: null });
    expect(upd.effective.monthlyCapMicros).toBe(5_000_000);
    expect((await call('PUT', url, { ...body, version: 1 })).json().error.code).toBe(
      'VERSION_CONFLICT',
    );
    expect((await call('PUT', url, { ...body, version: 5 })).json().error.code).toBe(
      'VERSION_CONFLICT',
    );
    expect((await call('PUT', `/tenants/${newId()}/ai`, body)).statusCode).toBe(404);
    const a = (
      await c.db
        .select()
        .from(platformAuditLog)
        .where(
          and(
            eq(platformAuditLog.tenantId, t.tenantId),
            eq(platformAuditLog.action, 'tenant.ai_update'),
          ),
        )
        .orderBy(asc(platformAuditLog.id))
    )[0];
    expect(a).toMatchObject({
      tenantId: t.tenantId,
      targetType: 'tenant',
      before: null,
      after: { enabled: true, monthlyCapMicros: 123_000 },
    });
    expect(
      (await c.db.select().from(tenantAiConfig).where(eq(tenantAiConfig.tenantId, t.tenantId)))
        .length,
    ).toBe(1);
  });
});

describe('usage and cost', () => {
  it('groupBy tenant / model / month totals equal the sum of the stored rows; validation; audit', async () => {
    const r1 = await ask(c.app, c.tokens.owner, 'best items');
    await ask(c.app, c.tokens.manager, 'sales');
    await ask(c.app, c.tokens.jeddah, 'sales [[fake:error:auth]]');
    expect(r1.events.at(-1)?.type).toBe('done');
    const rows = await c.db.select().from(aiUsage);
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
    const month = rows[0]?.periodMonth ?? '';
    const before = await auditCount('ai.usage_view');
    for (const groupBy of ['tenant', 'model', 'month'] as const) {
      const res = await call('GET', `/ai/usage?from=${month}&to=${month}&groupBy=${groupBy}`);
      expect(res.statusCode, res.body).toBe(200);
      const u = platformAiUsageSchema.parse(res.json());
      expect(u.totals).toMatchObject({
        calls: rows.length,
        errors: rows.filter((r) => r.outcome !== 'ok').length,
        requests: new Set(rows.map((r) => r.requestId)).size,
        inputTokens: sum((r) => r.inputTokens),
        cachedInputTokens: sum((r) => r.cachedInputTokens),
        outputTokens: sum((r) => r.outputTokens),
        costMicros: sum((r) => r.costMicros),
      });
      expect(u.rows.reduce((n, r) => n + r.costMicros, 0)).toBe(u.totals.costMicros);
      expect(u.rows.reduce((n, r) => n + r.calls, 0)).toBe(rows.length);
      if (groupBy === 'tenant')
        expect(u.rows[0]?.tenant).toMatchObject({ id: c.tenantId, slug: 'demo' });
      if (groupBy === 'model')
        expect(u.rows[0]?.model).toMatchObject({
          modelName: 'fake-1',
          providerName: 'Demo (fake)',
        });
      if (groupBy === 'month') expect(u.rows.map((x) => x.month)).toEqual([month]);
    }
    expect(await auditCount('ai.usage_view')).toBe(before + 3);
    const filtered = platformAiUsageSchema.parse(
      (
        await call('GET', `/ai/usage?from=${month}&to=${month}&groupBy=tenant&tenantId=${newId()}`)
      ).json(),
    );
    expect(filtered.rows).toEqual([]);
    expect(filtered.totals.calls).toBe(0);
    expect((await call('GET', `/ai/usage?from=2026-05&to=2026-03&groupBy=tenant`)).statusCode).toBe(
      400,
    );
    expect((await call('GET', `/ai/usage?from=2023-01&to=2026-03&groupBy=tenant`)).statusCode).toBe(
      400,
    );
    expect((await call('GET', `/ai/usage?from=2026-1&to=2026-03&groupBy=tenant`)).statusCode).toBe(
      400,
    );
    expect(
      (
        await call(
          'GET',
          `/ai/usage?from=${month}&to=${month}&groupBy=tenant`,
          undefined,
          c.tokens.owner,
        )
      ).statusCode,
    ).toBe(401);
  });
});

describe('review fixes', () => {
  it('changing a provider baseUrl shreds the stored key (audited); http URLs are refused', async () => {
    const created = aiProviderDtoSchema.parse(
      (
        await call('POST', '/ai/providers', { slug: 'url-test', name: 'U', adapter: 'openai' })
      ).json(),
    );
    await call('PUT', `/ai/providers/${created.id}/key`, { apiKey: KEY });
    expect((await provider('url-test')).key.set).toBe(true);
    const v = (await provider('url-test')).version;
    expect(
      (
        await call('PATCH', `/ai/providers/${created.id}`, {
          version: v,
          baseUrl: 'http://evil.test',
        })
      ).statusCode,
    ).toBe(400);
    expect((await provider('url-test')).key.set).toBe(true);
    const res = await call('PATCH', `/ai/providers/${created.id}`, {
      version: v,
      baseUrl: 'https://evil.test/v1',
    });
    expect(aiProviderDtoSchema.parse(res.json()).key).toMatchObject({ set: false, last4: null });
    const [row] = await c.db.select().from(aiProviders).where(eq(aiProviders.id, created.id));
    expect([row?.keyCiphertext, row?.keyIv, row?.keyAuthTag, row?.keyMasterId]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    const a = (
      await c.db
        .select()
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, 'ai.provider_update'))
        .orderBy(asc(platformAuditLog.id))
    ).at(-1);
    expect(a?.after).toMatchObject({ keyCleared: true });
    // an unchanged baseUrl or a rename keeps a key
    await call('PUT', `/ai/providers/${created.id}/key`, { apiKey: KEY });
    const v2 = (await provider('url-test')).version;
    await call('PATCH', `/ai/providers/${created.id}`, {
      version: v2,
      name: 'Renamed',
      baseUrl: 'https://evil.test/v1',
    });
    expect((await provider('url-test')).key.set).toBe(true);
  });

  it('rotation: a row that cannot be decrypted is reported, the others still rotate, the audit row is written', async () => {
    const t2 = `t2:${Buffer.alloc(32, 5).toString('base64')}`;
    const env2 = parseEnv({
      ...process.env,
      DATABASE_URL: c.env.DATABASE_URL,
      UPLOAD_DIR: c.env.UPLOAD_DIR,
      AI_MASTER_KEYS: `${TEST_MASTER_KEYS},${t2}`,
      AI_MASTER_KEY_ACTIVE: 't2',
    });
    const good = aiProviderDtoSchema.parse(
      (
        await call('POST', '/ai/providers', { slug: 'rot-good', name: 'G', adapter: 'openai' })
      ).json(),
    );
    const bad = aiProviderDtoSchema.parse(
      (
        await call('POST', '/ai/providers', { slug: 'rot-bad', name: 'B', adapter: 'openai' })
      ).json(),
    );
    await call('PUT', `/ai/providers/${good.id}/key`, { apiKey: KEY });
    await call('PUT', `/ai/providers/${bad.id}/key`, { apiKey: KEY });
    await c.db
      .update(aiProviders)
      .set({ keyAuthTag: Buffer.alloc(16).toString('base64') })
      .where(eq(aiProviders.id, bad.id));
    const before = await auditCount('ai.master_key_rotate');
    const r = await rotateMasterKey(c.db, env2);
    expect(r.failed).toEqual([bad.id]);
    expect(r.rotated).toBeGreaterThanOrEqual(1);
    expect(await auditCount('ai.master_key_rotate')).toBe(before + 1);
    const [g] = await c.db.select().from(aiProviders).where(eq(aiProviders.id, good.id));
    expect(g?.keyMasterId).toBe('t2');
    expect(decryptApiKey(parseMasterKeys(env2.AI_MASTER_KEYS, 't2'), good.id, g!)).toBe(KEY);
    const [b] = await c.db.select().from(aiProviders).where(eq(aiProviders.id, bad.id));
    expect(b?.keyMasterId).toBe('t1');
  });
});
