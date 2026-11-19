import { eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { tenants } from '../src/db/schema';
import type { Db } from '../src/db/client';
import { bearer } from './helpers';

export const api = '/api/v1';

/** Tiny JSON client over app.inject. */
export function client(app: FastifyInstance, token: string) {
  const call = (
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    payload?: unknown,
  ) =>
    app.inject({
      method,
      url: `${api}${url}`,
      headers: bearer(token),
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  return {
    get: (url: string) => call('GET', url),
    post: (url: string, body?: unknown) => call('POST', url, body ?? {}),
    patch: (url: string, body: unknown) => call('PATCH', url, body),
    put: (url: string, body: unknown) => call('PUT', url, body),
    del: (url: string) => call('DELETE', url),
  };
}
export type Client = ReturnType<typeof client>;

export const json = <T = Record<string, any>>(res: LightMyRequestResponse): T => res.json() as T; // eslint-disable-line @typescript-eslint/no-explicit-any

export const errOf = (res: LightMyRequestResponse) =>
  (res.json() as { error: { code: string; details?: any } }).error; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function syncSeq(db: Db, tenantId: string): Promise<number> {
  const [row] = await db
    .select({ s: tenants.syncSeq })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return row?.s ?? 0;
}

/** Builds a multipart/form-data body with a single file part. */
export function multipartFile(
  buf: Buffer,
  opts: {
    field?: string;
    filename?: string;
    contentType?: string;
    extraField?: [string, string];
  } = {},
) {
  const boundary = '----diyafTestBoundary7MA4YWxkTrZu0gW';
  const parts: Buffer[] = [];
  if (opts.extraField)
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${opts.extraField[0]}"\r\n\r\n${opts.extraField[1]}\r\n`,
      ),
    );
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${opts.field ?? 'file'}"; filename="${
        opts.filename ?? 'x.bin'
      }"\r\nContent-Type: ${opts.contentType ?? 'application/octet-stream'}\r\n\r\n`,
    ),
    buf,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return {
    payload: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
export const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 2),
]);
export const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0, 0, 0]),
  Buffer.from('WEBP'),
  Buffer.alloc(64, 3),
]);
