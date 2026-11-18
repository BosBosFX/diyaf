import { createHash, randomBytes } from 'node:crypto';

export const sha256Hex = (v: string) => createHash('sha256').update(v).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
export const newDeviceToken = () => `dvt_${randomToken()}`;
