import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createDb } from '../src/db/client';
import { parseEnv } from '../src/env';

/** LOGIN_RATE_LIMIT from env drives POST /auth/login when no explicit rateLimit option is given. */
describe('M5 login rate limit from env', () => {
  const env = parseEnv({ ...process.env, LOGIN_RATE_LIMIT: '3' });
  const { db, pool } = createDb(env.DATABASE_URL);
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({ env, db, logger: false });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('allows LOGIN_RATE_LIMIT attempts per minute, then answers 429', async () => {
    const login = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'nobody@example.test', password: 'wrong-password' },
      });
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await login()).statusCode);
    expect(codes).toEqual([401, 401, 401, 429]);
  });
});
