import {
  KDS_PING_INTERVAL_MS,
  kdsSnapshotSchema,
  kdsStatusBodySchema,
  kdsStatusParamsSchema,
  kdsStatusResponseSchema,
  kdsTicketsQuerySchema,
  type StreamHello,
} from '@diyaf/shared';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { deviceAuth } from '../../plugins/auth';
import { createProjector, isDeviceRevoked, type StreamConnection } from './projector';
import { changeTicketStatus } from './status';
import { loadKdsSnapshot } from './tickets';

const streamQuerySchema = z.object({ view: z.enum(['kds', 'pos']).optional() });
/** A slow client may buffer at most this much; beyond it the connection is dropped (it reconnects and gets a fresh snapshot). */
const MAX_BUFFERED_BYTES = 1_048_576;
const REVOKE_CHECK_MS = 5 * 60_000;

const kdsRoutes: FastifyPluginAsyncZod = async (app) => {
  const projector = createProjector(app.db, app.log);
  // preClose: open SSE responses would otherwise keep server.close() waiting forever
  app.addHook('preClose', async () => projector.closeAll());

  app.get(
    '/kds/tickets',
    {
      preHandler: app.requireDevice,
      schema: { querystring: kdsTicketsQuerySchema, response: { 200: kdsSnapshotSchema } },
    },
    async (request) => {
      const dev = deviceAuth(request);
      return loadKdsSnapshot(app.db, dev.tenantId, dev.branchId, request.query.stationId ?? null);
    },
  );

  app.post(
    '/kds/tickets/:orderId/status',
    {
      preHandler: app.requireDevice,
      schema: {
        params: kdsStatusParamsSchema,
        body: kdsStatusBodySchema,
        response: { 200: kdsStatusResponseSchema },
      },
    },
    async (request) =>
      changeTicketStatus(
        app.db,
        deviceAuth(request),
        request.params.orderId,
        request.body,
        request.log,
      ),
  );

  app.get(
    '/kds/stream',
    { preHandler: app.requireDevice, schema: { querystring: streamQuerySchema } },
    async (request, reply) => {
      const dev = deviceAuth(request);
      const raw = reply.raw;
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

      let ended = false;
      const write = (chunk: string): void => {
        if (ended || raw.destroyed || raw.writableEnded) return;
        try {
          raw.write(chunk);
          // Backpressure: no unbounded buffering. State is snapshot-based (#86), so dropping a
          // client that cannot keep up is safe: it reconnects and receives a full snapshot.
          if (raw.writableLength > MAX_BUFFERED_BYTES) end();
        } catch {
          // a dead socket is cleaned up by the close handler
        }
      };
      const timers: NodeJS.Timeout[] = [];
      let unregister = (): void => {};
      const end = (): void => {
        if (ended) return;
        ended = true;
        for (const t of timers) clearInterval(t);
        unregister();
        try {
          raw.end();
          // no keep-alive after a server-initiated end: lets app.close() and revokes finish promptly
          raw.socket?.destroySoon();
        } catch {
          // already closed
        }
      };
      const conn: StreamConnection = {
        deviceId: dev.deviceId,
        deviceType: dev.deviceType,
        view: request.query.view ?? dev.deviceType,
        tenantId: dev.tenantId,
        branchId: dev.branchId,
        send: (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
        end,
      };

      raw.on('close', end);
      const hello: StreamHello = {
        serverTime: new Date().toISOString(),
        deviceId: dev.deviceId,
        deviceType: dev.deviceType,
        branchId: dev.branchId,
        pingIntervalMs: KDS_PING_INTERVAL_MS,
      };
      conn.send('hello', hello);
      unregister = projector.register(conn);

      timers.push(setInterval(() => write(': ping\n\n'), KDS_PING_INTERVAL_MS).unref());
      timers.push(
        setInterval(() => {
          isDeviceRevoked(app.db, dev.tenantId, dev.deviceId)
            .then((revoked) => revoked && end())
            .catch((err) => request.log.warn({ err }, 'stream revoke check failed'));
        }, REVOKE_CHECK_MS).unref(),
      );
      if (raw.destroyed) end();
    },
  );
};

export default kdsRoutes;
