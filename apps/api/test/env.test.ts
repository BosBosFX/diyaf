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
    expect(() => parseEnv({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'false' })).toThrow(
      /COOKIE_SECURE/,
    );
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
        NODE_ENV: 'production',
        COOKIE_SECURE: 'true',
        UPLOAD_DIR: '/data/uploads',
      }).NODE_ENV,
    ).toBe('production');
  });
});
