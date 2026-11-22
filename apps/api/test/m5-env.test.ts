import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertSeedPasswordsSafe, findRepoRoot, parseEnv } from '../src/env';

const base = { JWT_SECRET: 'x'.repeat(40) };
const platform = { PLATFORM_JWT_SECRET: 'p'.repeat(40), DEPLOY_ENV: 'production' };
const repoRoot = path.resolve(import.meta.dirname, '../../..');

describe('M5 env (§14.3)', () => {
  it('UPLOAD_DIR: absolute is kept, relative resolves against the repo root from any cwd', () => {
    expect(parseEnv({ ...base, UPLOAD_DIR: '/data/uploads' }).UPLOAD_DIR).toBe('/data/uploads');
    expect(findRepoRoot(repoRoot)).toBe(repoRoot);
    expect(findRepoRoot(path.join(repoRoot, 'apps/api'))).toBe(repoRoot);
    expect(findRepoRoot(path.join(repoRoot, 'apps/api/src'))).toBe(repoRoot);
    // the default is relative; the vitest cwd is apps/api, yet it resolves against the repo root
    const dir = parseEnv({ ...base, UPLOAD_DIR: './data/uploads' }).UPLOAD_DIR;
    expect(dir).toBe(path.join(repoRoot, 'data/uploads'));
  });

  it('UPLOAD_DIR must be absolute in production', () => {
    const prod = { ...base, ...platform, NODE_ENV: 'production', COOKIE_SECURE: 'true' };
    expect(() => parseEnv({ ...prod, UPLOAD_DIR: 'uploads' })).toThrow(
      /UPLOAD_DIR must be absolute in production/,
    );
    expect(() => parseEnv({ ...prod })).toThrow(/UPLOAD_DIR must be absolute/);
    expect(parseEnv({ ...prod, UPLOAD_DIR: '/data/uploads' }).UPLOAD_DIR).toBe('/data/uploads');
  });

  it('API_HOST accepts :: (Railway) and keeps the 0.0.0.0 default', () => {
    expect(parseEnv({ ...base }).API_HOST).toBe('0.0.0.0');
    expect(parseEnv({ ...base, API_HOST: '::' }).API_HOST).toBe('::');
  });

  it('LOGIN_RATE_LIMIT defaults to 10 and is bounded 1..100000', () => {
    expect(parseEnv({ ...base }).LOGIN_RATE_LIMIT).toBe(10);
    expect(parseEnv({ ...base, LOGIN_RATE_LIMIT: '30' }).LOGIN_RATE_LIMIT).toBe(30);
    expect(() => parseEnv({ ...base, LOGIN_RATE_LIMIT: '0' })).toThrow(/LOGIN_RATE_LIMIT/);
    expect(() => parseEnv({ ...base, LOGIN_RATE_LIMIT: '100001' })).toThrow(/LOGIN_RATE_LIMIT/);
    expect(() => parseEnv({ ...base, LOGIN_RATE_LIMIT: 'abc' })).toThrow(/LOGIN_RATE_LIMIT/);
  });

  it('production seed guard refuses the default owner and manager passwords', () => {
    const prod = (extra: Record<string, string>) =>
      parseEnv({
        ...base,
        ...platform,
        NODE_ENV: 'production',
        COOKIE_SECURE: 'true',
        UPLOAD_DIR: '/data/uploads',
        ...extra,
      });
    const strong = {
      SEED_OWNER_PASSWORD: 'Str0ng-owner-pw',
      SEED_MANAGER_PASSWORD: 'Str0ng-mgr-pw',
    };
    expect(() => assertSeedPasswordsSafe(prod({}))).toThrow(/SEED_\*_PASSWORD must be changed/);
    expect(() =>
      assertSeedPasswordsSafe(prod({ SEED_OWNER_PASSWORD: strong.SEED_OWNER_PASSWORD })),
    ).toThrow(/must be changed/);
    expect(() =>
      assertSeedPasswordsSafe(prod({ SEED_MANAGER_PASSWORD: strong.SEED_MANAGER_PASSWORD })),
    ).toThrow(/must be changed/);
    expect(() => assertSeedPasswordsSafe(prod(strong))).not.toThrow();
    // dev and test keep the defaults
    expect(() => assertSeedPasswordsSafe(parseEnv({ ...base }))).not.toThrow();
  });
});
