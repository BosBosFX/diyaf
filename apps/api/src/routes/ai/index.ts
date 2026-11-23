import {
  AI_LIMITS,
  AI_ROLES,
  aiAskBodySchema,
  aiInsightQuerySchema,
  aiInsightResponseSchema,
  aiStatusSchema,
  aiToolsFor,
  type AiStreamEvent,
} from '@diyaf/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { loadEffectiveAiConfig } from '../../ai/config';
import { getInsight } from '../../ai/insight';
import { loadQuota } from '../../ai/ledger';
import { runAsk } from '../../ai/runner';
import { aiUsage } from '../../db/schema';
import { userAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { resolveScope, tenantToday } from '../reports/service';

/** A slow client may buffer at most this much; beyond it the stream is dropped. */
const MAX_BUFFERED_BYTES = 1_048_576;

/**
 * M16 «اسأل ضياف» tenant endpoints (§21.4). Guard: AI_ROLES with a password session (amr=pwd);
 * branch scope exactly as the reports. Nothing here returns a USD amount (#183).
 */
const aiRoutes: FastifyPluginAsyncZod = async (app) => {
  const guard = app.requireRole(...AI_ROLES);
  const open = new Set<AbortController>();
  // open SSE responses would otherwise keep server.close() waiting
  app.addHook('preClose', async () => {
    for (const c of open) c.abort();
  });

  app.get(
    '/ai/status',
    { onRequest: guard, schema: { response: { 200: aiStatusSchema } } },
    async (request) => {
      const auth = userAuth(request);
      const cfg = await loadEffectiveAiConfig(app.db, auth.tenantId, app.ai);
      const tools = aiToolsFor(auth).map((t) => t.name);
      const enabled = cfg.enabled && cfg.ready;
      if (!enabled)
        return {
          enabled: false,
          unavailableReason: cfg.enabled
            ? ('not_configured' as const)
            : ('tenant_disabled' as const),
          insightEnabled: false,
          quota: null,
          tools,
        };
      const { timezone } = await tenantToday(app.db, auth.tenantId);
      const { quota } = await loadQuota(
        app.db,
        auth.tenantId,
        timezone,
        cfg.capMicros,
        cfg.warnThresholdBp,
      );
      return {
        enabled: true,
        unavailableReason: null,
        insightEnabled: cfg.insightEnabled,
        quota,
        tools,
      };
    },
  );

  app.get(
    '/ai/insight',
    {
      onRequest: guard,
      schema: { querystring: aiInsightQuerySchema, response: { 200: aiInsightResponseSchema } },
    },
    async (request) => {
      const auth = userAuth(request);
      const scope = await resolveScope(app.db, auth, request.query.branchId);
      return getInsight(app.db, app.ai, auth, scope, request.log);
    },
  );

  app.post(
    '/ai/ask',
    {
      onRequest: guard,
      config: {
        rateLimit: {
          max: app.ai.askRateLimit,
          timeWindow: '1 minute',
          hook: 'preHandler',
          keyGenerator: (req: FastifyRequest) =>
            `ai:${req.auth?.kind === 'user' ? req.auth.userId : req.ip}`,
          errorResponseBuilder: (_req: unknown, ctx: { ttl: number }) =>
            new AppError('RATE_LIMITED', 'Too many requests', {
              reason: 'ai_rate_limit',
              retryAfterS: Math.max(1, Math.ceil(ctx.ttl / 1000)),
            }),
        },
      },
      schema: { body: aiAskBodySchema },
    },
    async (request, reply) => {
      const auth = userAuth(request);
      const body = request.body;
      const scope = await resolveScope(app.db, auth, body.branchId);
      const cfg = await loadEffectiveAiConfig(app.db, auth.tenantId, app.ai);
      if (!cfg.enabled)
        throw new AppError('AI_DISABLED', 'The assistant is switched off for this restaurant');
      if (!cfg.ready || !cfg.model)
        throw new AppError('AI_NOT_CONFIGURED', 'The assistant is not configured', {
          reason: cfg.notReadyReason ?? 'no_model',
        });
      const [dup] = await app.db
        .select({ id: aiUsage.id })
        .from(aiUsage)
        .where(and(eq(aiUsage.tenantId, auth.tenantId), eq(aiUsage.requestId, body.id)))
        .limit(1);
      if (dup) throw new AppError('CONFLICT', 'Record already exists', { reason: 'id_exists' });

      const { users, tenants } = app.ai.inflight;
      if (
        (users.get(auth.userId) ?? 0) >= AI_LIMITS.maxConcurrentAsksPerUser ||
        (tenants.get(auth.tenantId) ?? 0) >= AI_LIMITS.maxConcurrentAsksPerTenant
      )
        throw new AppError('RATE_LIMITED', 'Too many requests', { reason: 'ai_busy' });
      const release = (m: Map<string, number>, k: string) => {
        const n = (m.get(k) ?? 1) - 1;
        if (n <= 0) m.delete(k);
        else m.set(k, n);
      };
      users.set(auth.userId, (users.get(auth.userId) ?? 0) + 1);
      tenants.set(auth.tenantId, (tenants.get(auth.tenantId) ?? 0) + 1);
      const releaseAll = () => {
        release(users, auth.userId);
        release(tenants, auth.tenantId);
      };

      let tenant: { today: string; timezone: string };
      try {
        tenant = await tenantToday(app.db, auth.tenantId);
        const { quota } = await loadQuota(
          app.db,
          auth.tenantId,
          tenant.timezone,
          cfg.capMicros,
          cfg.warnThresholdBp,
        );
        if (quota.state === 'reached')
          throw new AppError('AI_QUOTA_REACHED', 'Monthly AI allowance reached', {
            resetsOn: quota.resetsOn,
          });
      } catch (err) {
        releaseAll();
        throw err;
      }

      // ── from here on every outcome is an SSE event (§21.4.1) ─────────────────────
      const raw = reply.raw;
      const abort = new AbortController();
      // attached first: a client that leaves at any later point aborts at once
      raw.on('close', () => abort.abort());
      open.add(abort);
      let ended = false;
      const write = (chunk: string): void => {
        if (ended || raw.destroyed || raw.writableEnded) return;
        try {
          raw.write(chunk);
          if (raw.writableLength > MAX_BUFFERED_BYTES) abort.abort();
        } catch {
          // a dead socket is cleaned up by the close handler
        }
      };
      let ping: NodeJS.Timeout | undefined;
      try {
        reply.hijack();
        raw.writeHead(200, {
          ...(reply.getHeaders() as Record<string, string>),
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          'x-request-id': request.id,
        });
        raw.flushHeaders();
        ping = setInterval(() => write(': ping\n\n'), AI_LIMITS.pingIntervalMs);
        ping.unref();
        if (raw.destroyed) abort.abort();
        await runAsk({
          db: app.db,
          host: app.ai,
          log: request.log,
          auth,
          body,
          scope,
          config: cfg,
          model: cfg.model,
          tenant,
          requestId: request.id,
          signal: abort.signal,
          emit: (e: AiStreamEvent) => write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`),
        });
      } finally {
        if (ping) clearInterval(ping);
        open.delete(abort);
        releaseAll();
        ended = true;
        try {
          raw.end();
          raw.socket?.destroySoon();
        } catch {
          // already closed
        }
      }
    },
  );
};

export default aiRoutes;
