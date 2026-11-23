import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/*
 * Provider API key store (ARCHITECTURE §21.2, #176): AES-256-GCM, a fresh random 12-byte IV per
 * encryption, 16-byte tag, AAD = `diyaf:ai-key:v1:<provider id>`, base64 columns. The master keys
 * come from env only. Plaintext keys never leave encrypt/decrypt callers' stack frames.
 */

export const MASTER_KEY_ID_RE = /^[a-z0-9]{1,16}$/;

export interface MasterKeys {
  /** id → 32-byte key. */
  keys: ReadonlyMap<string, Buffer>;
  /** The id used for new encryptions; null when no master keys are configured. */
  activeId: string | null;
}

export class MasterKeyConfigError extends Error {}

/** Parses AI_MASTER_KEYS + AI_MASTER_KEY_ACTIVE. Both empty = keys cannot be stored. Throws on a bad value. */
export function parseMasterKeys(
  rawKeys: string | undefined,
  active: string | undefined,
): MasterKeys {
  const raw = (rawKeys ?? '').trim();
  const activeId = (active ?? '').trim();
  if (!raw) {
    if (activeId)
      throw new MasterKeyConfigError('AI_MASTER_KEY_ACTIVE is set but AI_MASTER_KEYS is empty');
    return { keys: new Map(), activeId: null };
  }
  const keys = new Map<string, Buffer>();
  for (const part of raw.split(',')) {
    const entry = part.trim();
    const i = entry.indexOf(':');
    const id = i < 0 ? '' : entry.slice(0, i);
    const b64 = i < 0 ? '' : entry.slice(i + 1);
    if (!MASTER_KEY_ID_RE.test(id))
      throw new MasterKeyConfigError(
        'AI_MASTER_KEYS: each entry must be <id>:<base64>, id [a-z0-9]{1,16}',
      );
    if (keys.has(id)) throw new MasterKeyConfigError(`AI_MASTER_KEYS: duplicate id "${id}"`);
    const buf = Buffer.from(b64, 'base64');
    if (buf.length !== 32 || buf.toString('base64').replace(/=+$/, '') !== b64.replace(/=+$/, ''))
      throw new MasterKeyConfigError(
        `AI_MASTER_KEYS: key "${id}" must be base64 of exactly 32 bytes`,
      );
    keys.set(id, buf);
  }
  if (!activeId)
    throw new MasterKeyConfigError('AI_MASTER_KEY_ACTIVE is required when AI_MASTER_KEYS is set');
  if (!keys.has(activeId))
    throw new MasterKeyConfigError(`AI_MASTER_KEY_ACTIVE "${activeId}" is not in AI_MASTER_KEYS`);
  return { keys, activeId };
}

export interface EncryptedKey {
  keyCiphertext: string;
  keyIv: string;
  keyAuthTag: string;
  keyMasterId: string;
  keyLast4: string;
  keyFingerprint: string;
}

const aad = (providerId: string) => Buffer.from(`diyaf:ai-key:v1:${providerId}`, 'utf8');

/** First 12 hex chars of sha256(key). */
export const keyFingerprint = (key: string): string =>
  createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 12);

export function encryptApiKey(
  master: MasterKeys,
  providerId: string,
  apiKey: string,
): EncryptedKey {
  const id = master.activeId;
  const mk = id ? master.keys.get(id) : undefined;
  if (!id || !mk) throw new MasterKeyConfigError('no active master key');
  const key = apiKey.trim();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', mk, iv, { authTagLength: 16 });
  cipher.setAAD(aad(providerId));
  const ct = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  return {
    keyCiphertext: ct.toString('base64'),
    keyIv: iv.toString('base64'),
    keyAuthTag: cipher.getAuthTag().toString('base64'),
    keyMasterId: id,
    keyLast4: key.slice(-4),
    keyFingerprint: keyFingerprint(key),
  };
}

export interface StoredKey {
  keyCiphertext: string | null;
  keyIv: string | null;
  keyAuthTag: string | null;
  keyMasterId: string | null;
}

/** True when the key's master id is loaded (the DTO's `masterKeyAvailable`). */
export const masterKeyAvailable = (
  master: MasterKeys,
  stored: Pick<StoredKey, 'keyMasterId'>,
): boolean => stored.keyMasterId !== null && master.keys.has(stored.keyMasterId);

/**
 * Decrypts a stored key. null = no key stored or its master key is not loaded. Throws when the
 * ciphertext fails authentication (tampered, or copied to another provider row: the AAD differs).
 */
export function decryptApiKey(
  master: MasterKeys,
  providerId: string,
  stored: StoredKey,
): string | null {
  if (!stored.keyCiphertext || !stored.keyIv || !stored.keyAuthTag || !stored.keyMasterId)
    return null;
  const mk = master.keys.get(stored.keyMasterId);
  if (!mk) return null;
  const d = createDecipheriv('aes-256-gcm', mk, Buffer.from(stored.keyIv, 'base64'), {
    authTagLength: 16,
  });
  d.setAAD(aad(providerId));
  d.setAuthTag(Buffer.from(stored.keyAuthTag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(stored.keyCiphertext, 'base64')), d.final()]).toString(
    'utf8',
  );
}

/** Re-encrypts under the active master key (rotation). Returns null when it already uses it. */
export function reencryptApiKey(
  master: MasterKeys,
  providerId: string,
  stored: StoredKey,
): EncryptedKey | null {
  if (!master.activeId || stored.keyMasterId === master.activeId) return null;
  const plain = decryptApiKey(master, providerId, stored);
  if (plain === null) return null;
  return encryptApiKey(master, providerId, plain);
}
