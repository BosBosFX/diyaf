import { ERROR_STATUS, type ErrorCode } from '@diyaf/shared';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message?: string,
    public readonly details?: unknown,
  ) {
    super(message ?? code);
    this.name = 'AppError';
  }
}

function pgCode(err: unknown): string | undefined {
  let e = err as { code?: unknown; cause?: unknown } | undefined;
  for (let i = 0; e && i < 3; i++) {
    if (typeof e.code === 'string' && /^\d{5}$/.test(e.code)) return e.code;
    e = e.cause as typeof e;
  }
  return undefined;
}

function pgConstraint(err: unknown): string | undefined {
  let e = err as { constraint?: unknown; cause?: unknown } | undefined;
  for (let i = 0; e && i < 3; i++) {
    if (typeof e.constraint === 'string') return e.constraint;
    e = e.cause as typeof e;
  }
  return undefined;
}

/** unique-index name -> API field name (ARCHITECTURE §3.3 rule 8). */
const UNIQUE_FIELDS: Record<string, string> = {
  users_email_uq: 'email',
  tables_tenant_branch_name_uq: 'name',
};

const statusToCode = (s: number): ErrorCode =>
  s === 401
    ? 'UNAUTHENTICATED'
    : s === 403
      ? 'FORBIDDEN'
      : s === 404
        ? 'NOT_FOUND'
        : s === 429
          ? 'RATE_LIMITED'
          : 'VALIDATION_FAILED';

export default fp(async function errorsPlugin(app: FastifyInstance) {
  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      error: { code: 'NOT_FOUND', message: 'Route not found', requestId: request.id },
    });
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, request, reply) => {
    let code: ErrorCode;
    let message = err.message;
    let details: unknown;

    if (err instanceof AppError) {
      code = err.code;
      details = err.details;
    } else if (hasZodFastifySchemaValidationErrors(err)) {
      code = 'VALIDATION_FAILED';
      message = 'Request validation failed';
      details = err.validation.map((v) => ({ path: v.instancePath, message: v.message }));
    } else if (isResponseSerializationError(err)) {
      request.log.error({ err }, 'response serialization failed');
      code = 'INTERNAL';
      message = 'Internal server error';
    } else if (pgCode(err) === '23505') {
      code = 'CONFLICT';
      message = 'Record already exists';
      const constraint = pgConstraint(err) ?? '';
      const field = UNIQUE_FIELDS[constraint];
      if (!constraint.endsWith('_pkey') && !field)
        request.log.warn({ constraint }, 'unmapped unique violation');
      details = constraint.endsWith('_pkey')
        ? { reason: 'id_exists' }
        : { reason: 'duplicate', ...(field ? { field } : {}) };
    } else if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      code = statusToCode(err.statusCode);
    } else {
      request.log.error({ err }, 'unhandled error');
      code = 'INTERNAL';
      message = 'Internal server error';
    }

    // A body over the route limit is a client error in the envelope: 400 VALIDATION_FAILED (§3.4).
    if ((err as { code?: string }).code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      reply.code(400).send({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Request body too large',
          requestId: request.id,
        },
      });
      return;
    }

    const clientStatus =
      !(err instanceof AppError) &&
      code !== 'CONFLICT' &&
      err.statusCode &&
      err.statusCode >= 400 &&
      err.statusCode < 500
        ? err.statusCode
        : undefined;
    const status = clientStatus ?? ERROR_STATUS[code];
    reply.code(status).send({
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
        requestId: request.id,
      },
    });
  });
});
