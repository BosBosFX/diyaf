import { AI_DEFAULTS, newId } from '@diyaf/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { loadAiSettings } from '../ai/config';
import type { DbOrTx } from '../db/client';
import { aiModels, aiPlatformSettings, aiProviders, tenantAiConfig } from '../db/schema';

/*
 * M16 seed (ARCHITECTURE §21.10, #192). Idempotent by provider slug / wire model id: existing rows
 * are left untouched (prices stay as edited in the console). Prices are µUSD per 1M tokens
 * (input / cached input / output); researcher figures of 2026-11-23, editable in the console.
 */

const OPENAI_MODELS = [
  {
    modelId: 'gpt-6.2-astra',
    displayName: 'GPT-6.2 Astra',
    input: 8_000_000,
    cached: 400_000,
    output: 40_000_000,
  },
  {
    modelId: 'gpt-6.2-sol',
    displayName: 'GPT-6.2 Sol',
    input: 2_000_000,
    cached: 100_000,
    output: 10_000_000,
  },
  {
    modelId: 'gpt-6-luna',
    displayName: 'GPT-6 Luna',
    input: 100_000,
    cached: 10_000,
    output: 500_000,
  },
] as const;

export const DEFAULT_OPENAI_MODEL = 'gpt-6.2-sol';
export const FAKE_MODEL = 'fake-1';

async function ensureProvider(
  db: DbOrTx,
  p: { slug: string; name: string; adapter: 'openai' | 'fake' },
): Promise<string> {
  const [existing] = await db
    .select({ id: aiProviders.id })
    .from(aiProviders)
    .where(and(eq(aiProviders.slug, p.slug), isNull(aiProviders.deletedAt)))
    .limit(1);
  if (existing) return existing.id;
  const id = newId();
  await db.insert(aiProviders).values({ id, ...p, isEnabled: true });
  return id;
}

async function ensureModel(
  db: DbOrTx,
  providerId: string,
  m: { modelId: string; displayName: string; input: number; cached: number; output: number },
  reasoningEffort: 'low' | null,
): Promise<string> {
  const [existing] = await db
    .select({ id: aiModels.id })
    .from(aiModels)
    .where(
      and(
        eq(aiModels.providerId, providerId),
        eq(aiModels.modelId, m.modelId),
        isNull(aiModels.deletedAt),
      ),
    )
    .limit(1);
  if (existing) return existing.id;
  const id = newId();
  await db.insert(aiModels).values({
    id,
    providerId,
    modelId: m.modelId,
    displayName: m.displayName,
    isEnabled: true,
    inputPriceMicrosPerM: m.input,
    cachedInputPriceMicrosPerM: m.cached,
    outputPriceMicrosPerM: m.output,
    maxOutputTokens: AI_DEFAULTS.maxOutputTokens,
    reasoningEffort,
  });
  return id;
}

export interface AiSeedResult {
  /** ai_models.id of the fake model, or null (production). */
  fakeModelId: string | null;
  defaultModelId: string | null;
}

/** Settings singleton, OpenAI provider + 3 models (default sol), and the fake provider outside production. */
export async function seedAiPlatform(
  db: DbOrTx,
  opts: { includeFake: boolean },
): Promise<AiSeedResult> {
  await loadAiSettings(db);
  const openai = await ensureProvider(db, { slug: 'openai', name: 'OpenAI', adapter: 'openai' });
  const modelIds = new Map<string, string>();
  for (const m of OPENAI_MODELS) modelIds.set(m.modelId, await ensureModel(db, openai, m, 'low'));

  let fakeModelId: string | null = null;
  if (opts.includeFake) {
    const fake = await ensureProvider(db, { slug: 'fake', name: 'Demo (fake)', adapter: 'fake' });
    // priced like sol so caps and costs demo realistically
    fakeModelId = await ensureModel(
      db,
      fake,
      {
        modelId: FAKE_MODEL,
        displayName: 'Demo model (fake-1)',
        input: 2_000_000,
        cached: 100_000,
        output: 10_000_000,
      },
      null,
    );
  }

  const [settings] = await db
    .select()
    .from(aiPlatformSettings)
    .where(eq(aiPlatformSettings.id, 1))
    .limit(1);
  let defaultModelId = settings?.defaultModelId ?? null;
  if (!defaultModelId) {
    defaultModelId = modelIds.get(DEFAULT_OPENAI_MODEL) ?? null;
    if (defaultModelId)
      await db
        .update(aiPlatformSettings)
        .set({ defaultModelId })
        .where(eq(aiPlatformSettings.id, 1));
  }
  return { fakeModelId, defaultModelId };
}

/** The demo tenant works without a key: its override points at the fake model (§21.10). Idempotent. */
export async function seedDemoAiConfig(
  db: DbOrTx,
  tenantId: string,
  fakeModelId: string | null,
): Promise<boolean> {
  if (!fakeModelId) return false;
  const [existing] = await db
    .select({ id: tenantAiConfig.id })
    .from(tenantAiConfig)
    .where(eq(tenantAiConfig.tenantId, tenantId))
    .limit(1);
  if (existing) return false;
  await db.insert(tenantAiConfig).values({
    id: newId(),
    tenantId,
    enabled: true,
    modelId: fakeModelId,
    monthlyCapMicros: null,
    insightEnabled: true,
  });
  return true;
}
