import {
  createAiGateway,
  createFakeAdapter,
  createOpenAiAdapter,
  createProviderRegistry,
  type AiGateway,
  type CredentialResolver,
  type GatewayLogger,
} from '@diyaf/ai-gateway';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { aiProviders } from '../db/schema';
import type { Env } from '../env';
import { createFakeScript } from './fake-script';
import { decryptApiKey, parseMasterKeys, type MasterKeys } from './key-store';

/**
 * The HOST side of the AI gateway (§21.1.1): the only module that builds the gateway. It wires the
 * provider registry (OpenAI + the scripted fake) to a DB-backed credential resolver. The decrypted
 * key exists only inside `resolve()`: never cached, logged or put in an error.
 */
export interface AiHost {
  gateway: AiGateway;
  masterKeys: MasterKeys;
  operatorEnabled: boolean;
  askRateLimit: number;
  /** In-process concurrency guard (§21.4.4): 1 per user, 3 per tenant (one replica, #125). */
  inflight: { users: Map<string, number>; tenants: Map<string, number> };
  adapterKinds: () => string[];
  /** Does this adapter need an API key? (false for the fake). */
  needsKey: (adapter: string) => boolean;
}

export function createAiHost(db: Db, env: Env, logger: GatewayLogger): AiHost {
  const masterKeys = parseMasterKeys(env.AI_MASTER_KEYS, env.AI_MASTER_KEY_ACTIVE);
  // The scripted fake never exists in production (§21.10): not registered, so it cannot be created or called.
  const registry = createProviderRegistry([
    createOpenAiAdapter(),
    ...(env.DEPLOY_ENV === 'production'
      ? []
      : [createFakeAdapter({ script: createFakeScript(), chunkDelayMs: env.AI_FAKE_DELAY_MS })]),
  ]);
  const reported = new Set<string>();
  const credentials: CredentialResolver = {
    async resolve(providerId) {
      const [p] = await db
        .select()
        .from(aiProviders)
        .where(and(eq(aiProviders.id, providerId), isNull(aiProviders.deletedAt)))
        .limit(1);
      if (!p || !p.isEnabled) return null;
      let apiKey: string | null = null;
      if (p.keyCiphertext) {
        try {
          apiKey = decryptApiKey(masterKeys, p.id, p);
        } catch {
          apiKey = null;
        }
        if (apiKey === null && !reported.has(p.id)) {
          reported.add(p.id);
          logger.error({ providerId: p.id, masterKeyId: p.keyMasterId }, 'ai.key_unavailable');
        }
      }
      return { providerId: p.id, adapter: p.adapter, apiKey, baseUrl: p.baseUrl };
    },
  };
  const gateway = createAiGateway({ registry, credentials, logger });
  const kinds = registry.list();
  return {
    gateway,
    masterKeys,
    operatorEnabled: env.AI_ENABLED,
    askRateLimit: env.AI_ASK_RATE_LIMIT,
    inflight: { users: new Map(), tenants: new Map() },
    adapterKinds: () => kinds.map((k) => k.kind),
    needsKey: (adapter) => kinds.find((k) => k.kind === adapter)?.needsKey ?? true,
  };
}
