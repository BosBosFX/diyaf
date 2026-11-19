import { z } from 'zod';

/**
 * Image uploads (ARCHITECTURE §3.3 "Uploads").
 * `POST /api/v1/uploads` takes multipart/form-data with exactly one file part named `file`.
 * The type is decided by magic bytes only (the client's mimetype and filename are ignored):
 *   jpeg: FF D8 FF            → .jpg
 *   png:  89 50 4E 47 0D 0A 1A 0A → .png
 *   webp: 'RIFF' (bytes 0..3) and 'WEBP' (bytes 8..11) → .webp
 * Stored as `<UPLOAD_DIR>/<tenantId>/<uuidv4>.<ext>`, served publicly at `/uploads/<tenantId>/<file>`.
 */
export const UPLOAD_FIELD_NAME = 'file';
/** Default for env UPLOAD_MAX_BYTES (2 MiB). The server's env value is authoritative. */
export const UPLOAD_MAX_BYTES_DEFAULT = 2 * 1024 * 1024;
export const UPLOAD_IMAGE_TYPES = ['jpg', 'png', 'webp'] as const;
export type UploadImageType = (typeof UPLOAD_IMAGE_TYPES)[number];
/** For `<input type="file" accept=…>`. */
export const UPLOAD_ACCEPT = 'image/jpeg,image/png,image/webp';

/**
 * A stored image reference (items.image_url, categories.image_url, tenants.logo_url).
 * Same-origin relative path only: `/uploads/<tenantId uuid>/<name>.<jpg|png|webp>`.
 * `<name>` is a uuid for uploads, or `seed-<slug>` for demo-seed images.
 * The server additionally rejects (400 VALIDATION_FAILED) a path whose tenant segment ≠ auth.tenantId.
 */
export const uploadUrlSchema = z
  .string()
  .trim()
  .regex(
    /^\/uploads\/[0-9a-f-]{36}\/[A-Za-z0-9_-]{1,100}\.(?:jpg|png|webp)$/,
    'Image must be an uploaded file',
  );

/** 201 response of POST /uploads. `url` is a value accepted by `uploadUrlSchema`. */
export const uploadResponseSchema = z.object({ url: z.string() });
export type UploadResponse = z.infer<typeof uploadResponseSchema>;
