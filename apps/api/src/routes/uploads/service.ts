import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { UploadImageType } from '@diyaf/shared';

/** Image type from magic bytes only; the client's mimetype and filename are never trusted. */
export function sniffImage(buf: Buffer): UploadImageType | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'png';
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buf.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'webp';
  return null;
}

export async function storeUpload(
  uploadDir: string,
  tenantId: string,
  buf: Buffer,
  ext: UploadImageType,
): Promise<string> {
  const dir = path.join(uploadDir, tenantId);
  await mkdir(dir, { recursive: true });
  const name = `${randomUUID()}.${ext}`;
  await writeFile(path.join(dir, name), buf, { flag: 'wx' });
  return `/uploads/${tenantId}/${name}`;
}
