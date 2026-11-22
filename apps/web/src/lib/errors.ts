import type { TFunction } from 'i18next';
import { ApiError } from './api-client';

interface Issue {
  path?: (string | number)[];
  message?: string;
}

function issuesOf(details: unknown): Issue[] {
  if (Array.isArray(details)) return details as Issue[];
  if (details && typeof details === 'object' && 'issues' in details) {
    const i = (details as { issues: unknown }).issues;
    if (Array.isArray(i)) return i as Issue[];
  }
  return [];
}

function reasonOf(details: unknown): string | undefined {
  if (details && typeof details === 'object' && 'reason' in details) {
    const r = (details as { reason: unknown }).reason;
    return typeof r === 'string' ? r : undefined;
  }
  return undefined;
}

export function isVersionConflict(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'VERSION_CONFLICT';
}

/** Server issue codes ('password_required', 'foreign_upload', …) → translated text, or null. */
export function issueText(t: TFunction, code: string | undefined): string | null {
  if (!code) return null;
  const key = `adminErrors.issue.${code}`;
  const text = t(key, { defaultValue: '' });
  return text || null;
}

/** Field-level server issues: { email: '…', password: '…' } (first message per field). */
export function serverFieldErrors(t: TFunction, err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_FAILED') return out;
  for (const i of issuesOf(err.details)) {
    const field = i.path?.[0];
    const text = issueText(t, i.message);
    if (typeof field === 'string' && text && !out[field]) out[field] = text;
  }
  return out;
}

/**
 * Branch deactivation refused (#149): 409 has_dependants { devices, shifts } reads as "close the
 * open shifts / revoke the devices first"; every other error uses `errorMessage`.
 */
export function branchErrorMessage(t: TFunction, err: unknown): string {
  if (
    err instanceof ApiError &&
    err.code === 'CONFLICT' &&
    reasonOf(err.details) === 'has_dependants'
  ) {
    const deps = (err.details as { dependants?: Record<string, number> }).dependants ?? {};
    const parts = Object.entries(deps)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => t(`adminErrors.dependants.${k}`, { n, defaultValue: k }));
    if (parts.length > 0) {
      const list = parts.join(t('common.listSeparator'));
      return t('adminErrors.branchHasDependants', { list });
    }
  }
  return errorMessage(t, err);
}

/** One translated sentence for any failed request. */
export function errorMessage(t: TFunction, err: unknown): string {
  if (!(err instanceof ApiError)) return t('errors.UNKNOWN');
  const d = err.details;
  switch (err.code) {
    case 'VERSION_CONFLICT': {
      const section =
        d && typeof d === 'object' && 'section' in d
          ? (d as { section?: string }).section
          : undefined;
      return section
        ? t('adminErrors.versionConflictSection', { section: t(`adminErrors.section.${section}`) })
        : t('adminErrors.versionConflict');
    }
    case 'CONFLICT': {
      const reason = reasonOf(d);
      if (reason === 'has_dependants') {
        const deps =
          d && typeof d === 'object' && 'dependants' in d
            ? ((d as { dependants?: Record<string, number> }).dependants ?? {})
            : {};
        const list = Object.entries(deps)
          .filter(([, n]) => n > 0)
          .map(([k, n]) => t(`adminErrors.dependants.${k}`, { n: n, defaultValue: k }))
          .join('، ');
        return list
          ? t('adminErrors.hasDependants', { list })
          : t('adminErrors.hasDependantsGeneric');
      }
      if (reason === 'duplicate') {
        const field =
          d && typeof d === 'object' && 'field' in d ? String((d as { field: unknown }).field) : '';
        return t('adminErrors.duplicate', {
          field: t(`adminErrors.field.${field}`, { defaultValue: field }),
        });
      }
      if (reason === 'last_owner') return t('adminErrors.lastOwner');
      if (reason === 'last_branch') return t('adminErrors.lastBranch');
      if (reason === 'id_exists') return t('adminErrors.idExists');
      return t('errors.CONFLICT');
    }
    case 'INVALID_CREDENTIALS':
      // A wrong manager-approval PIN is not a failed sign-in (PinPad tags it `context: 'approval'`).
      if (d && typeof d === 'object' && (d as { context?: unknown }).context === 'approval') {
        return t('pos.approval.incorrectPin');
      }
      return t('errors.INVALID_CREDENTIALS');
    case 'FORBIDDEN': {
      const reason = reasonOf(d);
      const text = reason ? t(`adminErrors.forbidden.${reason}`, { defaultValue: '' }) : '';
      return text || t('errors.FORBIDDEN');
    }
    case 'VALIDATION_FAILED': {
      const reason = reasonOf(d);
      if (reason === 'too_large') {
        const max =
          d && typeof d === 'object' && 'maxBytes' in d
            ? Number((d as { maxBytes: number }).maxBytes)
            : 0;
        return t('adminErrors.upload.too_large', { mb: Math.round(max / 1024 / 1024) || 2 });
      }
      if (reason === 'missing_file' || reason === 'unsupported_type')
        return t(`adminErrors.upload.${reason}`);
      const first = issuesOf(d)
        .map((i) => issueText(t, i.message))
        .find(Boolean);
      return first ?? t('errors.VALIDATION_FAILED');
    }
    default: {
      const text = t(`errors.${err.code}`, { defaultValue: '' });
      return text || t('errors.UNKNOWN');
    }
  }
}
