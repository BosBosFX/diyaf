import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { aiProviders } from '../db/schema';
import type { Env } from '../env';
import { parseMasterKeys, reencryptApiKey } from '../ai/key-store';
import { writeAudit } from '../lib/platform-audit';

export interface RotateResult {
  rotated: number;
  /** Keys whose master key id is not loaded: cannot be re-encrypted. */
  skipped: number;
  /** Provider ids whose key failed to decrypt/re-encrypt (left untouched). */
  failed: string[];
  to: string;
}

/**
 * `npm run ai:rotate-master-key` (§21.2): re-encrypts every stored provider key whose master id is
 * not the active one, in one transaction per provider, then writes ONE audit row (actor `cli`).
 * Prints counts only.
 */
export async function rotateMasterKey(
  db: Db,
  env: Pick<Env, 'AI_MASTER_KEYS' | 'AI_MASTER_KEY_ACTIVE'>,
): Promise<RotateResult> {
  const master = parseMasterKeys(env.AI_MASTER_KEYS, env.AI_MASTER_KEY_ACTIVE);
  if (!master.activeId) throw new Error('AI_MASTER_KEYS / AI_MASTER_KEY_ACTIVE are not configured');
  const to = master.activeId;
  const providers = await db
    .select({ id: aiProviders.id })
    .from(aiProviders)
    .where(and(isNull(aiProviders.deletedAt), isNotNull(aiProviders.keyCiphertext)));
  let rotated = 0;
  let skipped = 0;
  const failed: string[] = [];
  for (const { id } of providers) {
    try {
      await db.transaction(async (tx) => {
        const [p] = await tx.select().from(aiProviders).where(eq(aiProviders.id, id)).for('update');
        if (!p || p.keyMasterId === to) return;
        const enc = reencryptApiKey(master, id, p);
        if (!enc) {
          skipped++;
          return;
        }
        await tx
          .update(aiProviders)
          .set({
            keyCiphertext: enc.keyCiphertext,
            keyIv: enc.keyIv,
            keyAuthTag: enc.keyAuthTag,
            keyMasterId: enc.keyMasterId,
            version: sql`${aiProviders.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(aiProviders.id, id));
        rotated++;
      });
    } catch {
      // this row stays as it was (its transaction rolled back); the others carry on
      failed.push(id);
    }
  }
  await writeAudit(db, null, {
    action: 'ai.master_key_rotate',
    after: { providers: rotated, failed: failed.length, to },
    actor: { adminId: null, email: 'cli' },
  });
  return { rotated, skipped, failed, to };
}
