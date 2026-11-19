import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { uploadUrlSchema } from '@diyaf/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bearer,
  createTestApp,
  createTestTenant,
  loginOwner,
  type TestCtx,
  type TestTenant,
} from './helpers';
import { JPEG, PNG, WEBP, client, errOf, json, multipartFile, type Client } from './m1-helpers';
import { TEST_UPLOAD_DIR } from './config';

let ctx: TestCtx;
let a: TestTenant;
let b: TestTenant;
let tokenA: string;
let A: Client;

beforeAll(async () => {
  ctx = await createTestApp();
  a = await createTestTenant(ctx.db, 'A');
  b = await createTestTenant(ctx.db, 'B');
  tokenA = (await loginOwner(ctx.app, a)).token;
  A = client(ctx.app, tokenA);
});
afterAll(async () => {
  await ctx.close();
});

const upload = (buf: Buffer, opts: Parameters<typeof multipartFile>[1] = {}, token = tokenA) => {
  const m = multipartFile(buf, opts);
  return ctx.app.inject({
    method: 'POST',
    url: '/api/v1/uploads',
    headers: { ...bearer(token), 'content-type': m.contentType },
    payload: m.payload,
  });
};

describe('POST /uploads', () => {
  it.each([
    ['jpg', JPEG],
    ['png', PNG],
    ['webp', WEBP],
  ] as const)(
    'stores a %s by magic bytes (client mimetype and filename ignored)',
    async (ext, buf) => {
      const res = await upload(buf, {
        filename: 'evil.exe',
        contentType: 'application/x-msdownload',
      });
      expect(res.statusCode).toBe(201);
      const { url } = json<{ url: string }>(res);
      expect(url).toMatch(new RegExp(`^/uploads/${a.tenantId}/[0-9a-f-]{36}\\.${ext}$`));
      expect(uploadUrlSchema.safeParse(url).success).toBe(true);
      const onDisk = await readFile(path.join(TEST_UPLOAD_DIR, url.replace('/uploads/', '')));
      expect(onDisk.equals(buf)).toBe(true);
    },
  );

  it('serves the file publicly (no auth) with cache and nosniff headers', async () => {
    const { url } = json<{ url: string }>(await upload(PNG));
    const res = await ctx.app.inject({ method: 'GET', url });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.rawPayload.equals(PNG)).toBe(true);
  });

  it('a stored image url is accepted by an item/category of the same tenant', async () => {
    const { url } = json<{ url: string }>(await upload(JPEG));
    const res = await A.post('/categories', { nameAr: 'ص', nameEn: 'Pic', imageUrl: url });
    expect(res.statusCode).toBe(201);
  });

  it('does not list directories or serve unknown/dot/traversal paths', async () => {
    await upload(JPEG);
    for (const url of [
      '/uploads/',
      '/uploads',
      `/uploads/${a.tenantId}/`,
      `/uploads/${a.tenantId}`,
      `/uploads/${a.tenantId}/nope.jpg`,
      '/uploads/../package.json',
      '/uploads/%2e%2e/package.json',
      `/uploads/${a.tenantId}/.hidden`,
    ]) {
      const res = await ctx.app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBeGreaterThanOrEqual(400);
      expect(res.statusCode, url).toBeLessThan(500);
      expect(res.body).not.toMatch(/\.jpg/);
    }
  });

  it('writes into the tenant folder only', async () => {
    const res = await upload(JPEG, {}, (await loginOwner(ctx.app, b)).token);
    const { url } = json<{ url: string }>(res);
    expect(url.startsWith(`/uploads/${b.tenantId}/`)).toBe(true);
    const files = await readdir(path.join(TEST_UPLOAD_DIR, b.tenantId));
    expect(files).toContain(url.split('/').pop());
  });

  it('rejects unsupported types (text, svg, gif, truncated headers, disguised) with unsupported_type', async () => {
    const before = await readdir(path.join(TEST_UPLOAD_DIR, a.tenantId));
    for (const [buf, ct] of [
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml'],
      [Buffer.from('GIF89a......'), 'image/gif'],
      [Buffer.from('hello'), 'image/jpeg'],
      [Buffer.from([0xff, 0xd8]), 'image/jpeg'],
      [Buffer.from('RIFF....WAVEfmt '), 'image/webp'],
      [Buffer.alloc(0), 'image/png'],
    ] as const) {
      const res = await upload(buf, { contentType: ct, filename: 'a.png' });
      expect(res.statusCode).toBe(400);
      expect(errOf(res)).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { reason: 'unsupported_type' },
      });
    }
    expect(await readdir(path.join(TEST_UPLOAD_DIR, a.tenantId))).toEqual(before);
  });

  it('rejects a file over UPLOAD_MAX_BYTES with too_large and the limit', async () => {
    const big = Buffer.concat([JPEG, Buffer.alloc(2 * 1024 * 1024 + 10, 7)]);
    const res = await upload(big);
    expect(res.statusCode).toBe(400);
    expect(errOf(res)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { reason: 'too_large', maxBytes: 2097152 },
    });
    // exactly at the limit is accepted
    const exact = Buffer.concat([JPEG, Buffer.alloc(2 * 1024 * 1024 - JPEG.length, 7)]);
    expect((await upload(exact)).statusCode).toBe(201);
  });

  it('rejects a missing file, a wrongly named part and non-multipart bodies; ignores extra fields', async () => {
    const wrongName = await upload(JPEG, { field: 'image' });
    expect(errOf(wrongName).details).toEqual({ reason: 'missing_file' });
    // fields: 0 -> other fields are discarded by busboy, never stored or used
    const extra = await upload(JPEG, { extraField: ['note', 'hi'] });
    expect(extra.statusCode).toBe(201);
    const json1 = await A.post('/uploads', { file: 'x' });
    expect(json1.statusCode).toBe(400);
    expect(errOf(json1).details).toEqual({ reason: 'missing_file' });
    const empty = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: { ...bearer(tokenA), 'content-type': 'multipart/form-data; boundary=xyz' },
      payload: '--xyz--\r\n',
    });
    expect(empty.statusCode).toBe(400);
    expect(errOf(empty).details).toEqual({ reason: 'missing_file' });
  });

  it('requires a back-office session', async () => {
    const m = multipartFile(JPEG);
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: { 'content-type': m.contentType },
      payload: m.payload,
    });
    expect(res.statusCode).toBe(401);
  });
});
