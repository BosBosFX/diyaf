import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/env';

const base = { JWT_SECRET: 'x'.repeat(40) };

describe('env', () => {
  it('trust proxy defaults to false and parses counts and CIDRs', () => {
    expect(parseEnv({ ...base }).TRUST_PROXY).toBe(false);
    expect(parseEnv({ ...base, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
    expect(parseEnv({ ...base, TRUST_PROXY: 'loopback' }).TRUST_PROXY).toBe('loopback');
  });
  it('refuses insecure production config', () => {
    expect(() =>
      parseEnv({
        ...base,
        PLATFORM_JWT_SECRET: 'p'.repeat(40),
        NODE_ENV: 'production',
        COOKIE_SECURE: 'false',
      }),
    ).toThrow(/COOKIE_SECURE/);
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        COOKIE_SECURE: 'true',
        JWT_SECRET: 'dev-only-insecure-jwt-secret-change-me-0123456789',
      }),
    ).toThrow(/JWT_SECRET/);
    expect(
      parseEnv({
        ...base,
        PLATFORM_JWT_SECRET: 'p'.repeat(40),
        DEPLOY_ENV: 'demo',
        NODE_ENV: 'production',
        COOKIE_SECURE: 'true',
        UPLOAD_DIR: '/data/uploads',
      }).DEPLOY_ENV,
    ).toBe('demo');
    const prod = {
      ...base,
      NODE_ENV: 'production',
      COOKIE_SECURE: 'true',
      UPLOAD_DIR: '/data/uploads',
    };
    const plat = { PLATFORM_JWT_SECRET: 'p'.repeat(40), DEPLOY_ENV: 'production' };
    expect(() => parseEnv({ ...prod, ...plat, PLATFORM_JWT_SECRET: undefined as never })).toThrow(
      /PLATFORM_JWT_SECRET/,
    );
    expect(() => parseEnv({ ...prod, ...plat, PLATFORM_JWT_SECRET: base.JWT_SECRET })).toThrow(
      /must differ/,
    );
    expect(() => parseEnv({ ...prod, ...plat, DEPLOY_ENV: undefined as never })).toThrow(
      /DEPLOY_ENV/,
    );
    expect(() => parseEnv({ ...prod, ...plat, DEPLOY_ENV: 'staging' })).toThrow(/DEPLOY_ENV/);
    expect(parseEnv({ ...base }).DEPLOY_ENV).toBe('development');
  });

  it('PLATFORM_JWT_SECRET: derived in plain development, required elsewhere (#155)', () => {
    const a = parseEnv({ ...base });
    const b = parseEnv({ ...base, JWT_SECRET: 'y'.repeat(40) });
    expect(a.PLATFORM_JWT_SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(a.PLATFORM_JWT_SECRET).not.toBe(base.JWT_SECRET);
    expect(a.PLATFORM_JWT_SECRET).not.toBe(b.PLATFORM_JWT_SECRET);
    expect(parseEnv({ ...base }).PLATFORM_JWT_SECRET).toBe(a.PLATFORM_JWT_SECRET);
    expect(() => parseEnv({ ...base, DEPLOY_ENV: 'demo' })).toThrow(/PLATFORM_JWT_SECRET/);
    expect(() => parseEnv({ ...base, DEPLOY_ENV: 'production' })).toThrow(/PLATFORM_JWT_SECRET/);
    expect(() =>
      parseEnv({ ...base, DEPLOY_ENV: 'demo', PLATFORM_JWT_SECRET: base.JWT_SECRET }),
    ).toThrow(/must differ/);
    expect(
      parseEnv({ ...base, DEPLOY_ENV: 'demo', PLATFORM_JWT_SECRET: 'p'.repeat(40) })
        .PLATFORM_JWT_SECRET,
    ).toBe('p'.repeat(40));
  });
});
