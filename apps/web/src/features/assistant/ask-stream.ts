import { aiStreamEventSchema, type AiAskBody, type AiStreamEvent } from '@diyaf/shared';
import { API_BASE, ApiError, refreshSession } from '../../lib/api-client';
import { createSseParser } from '../../lib/sse';
import { toError } from '../../sync/http';
import { reportOutcome, reportReachable } from '../../sync/reachability';
import { useAuthStore } from '../../stores/auth-store';

/*
 * One-shot `POST /ai/ask` as Server-Sent Events over a fetch stream (ARCHITECTURE §21.4.1, §21.9).
 * Everything that can fail before the first byte throws an ApiError from the JSON envelope (after
 * ONE refresh on a pre-stream 401 TOKEN_EXPIRED). After a 200, every outcome is an event; the
 * promise resolves with how the stream ended:
 *  - 'finished': a terminal `done` or `error` event arrived;
 *  - 'incomplete': the stream broke (network, proxy cut, invalid event) before a terminal event.
 *    There is no automatic retry: an ask costs money.
 *  - 'aborted': the caller aborted (Stop button, closing the app).
 */

export type AskStreamEnd = 'finished' | 'incomplete' | 'aborted';

/** Reads an SSE response body, validating each event; stops at the first terminal event. */
export async function readAskStream(
  res: Response,
  onEvent: (e: AiStreamEvent) => void,
  signal?: AbortSignal,
): Promise<AskStreamEnd> {
  if (!res.body) return 'incomplete';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let terminal = false;
  let invalid = false;
  const parser = createSseParser((msg) => {
    if (terminal || invalid) return;
    let ev: AiStreamEvent;
    try {
      ev = aiStreamEventSchema.parse(JSON.parse(msg.data));
    } catch {
      invalid = true;
      return;
    }
    if (ev.type === 'done' || ev.type === 'error') terminal = true;
    onEvent(ev);
  });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
      if (terminal || invalid) break;
    }
    if (!terminal && !invalid) parser.push(decoder.decode());
  } catch {
    /* aborted or the connection dropped */
  }
  if (terminal || invalid) void reader.cancel().catch(() => undefined);
  if (terminal) return 'finished';
  if (signal?.aborted) return 'aborted';
  return 'incomplete';
}

export async function askStream(
  body: AiAskBody,
  opts: { signal: AbortSignal; onEvent: (e: AiStreamEvent) => void },
): Promise<AskStreamEnd> {
  for (let attempt = 0; ; attempt++) {
    const token = useAuthStore.getState().accessToken;
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/ai/ask`, {
        method: 'POST',
        headers: {
          Accept: 'text/event-stream',
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
        cache: 'no-store',
        credentials: 'same-origin',
        signal: opts.signal,
      });
    } catch {
      if (opts.signal.aborted) return 'aborted';
      const err = new ApiError(0, 'NETWORK', 'Network error');
      reportOutcome(err);
      throw err;
    }
    if (!res.ok) {
      const err = await toError(res);
      reportOutcome(err);
      const me = useAuthStore.getState().user;
      if (err.code === 'TOKEN_EXPIRED' && attempt === 0 && me?.amr !== 'pin') {
        if (await refreshSession()) continue;
        useAuthStore.getState().clear();
      }
      throw err;
    }
    reportReachable();
    return readAskStream(res, opts.onEvent, opts.signal);
  }
}
