import { UPLOAD_FIELD_NAME, UPLOAD_IMAGE_TYPES, UPLOAD_MAX_BYTES_DEFAULT } from '@diyaf/shared';
import type { UploadResponse } from '@diyaf/shared';
import { ApiError, request } from './api-client';

const MIME_OK = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** POST /uploads. Pre-checks type and size so the user gets an instant message (server re-checks). */
export async function uploadImage(file: File): Promise<string> {
  if (
    !MIME_OK.has(file.type) &&
    !UPLOAD_IMAGE_TYPES.some((x) => file.name.toLowerCase().endsWith(`.${x}`))
  ) {
    throw new ApiError(400, 'VALIDATION_FAILED', 'unsupported', undefined, {
      reason: 'unsupported_type',
    });
  }
  if (file.size > UPLOAD_MAX_BYTES_DEFAULT) {
    throw new ApiError(400, 'VALIDATION_FAILED', 'too large', undefined, {
      reason: 'too_large',
      maxBytes: UPLOAD_MAX_BYTES_DEFAULT,
    });
  }
  const body = new FormData();
  body.append(UPLOAD_FIELD_NAME, file);
  const res = await request<UploadResponse>('/uploads', { method: 'POST', body, auth: 'user' });
  return res.url;
}
