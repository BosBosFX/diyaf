import type { JsonSchemaObject } from '@diyaf/ai-gateway';
import { AI_TOOL_ARGS, type AiToolName } from '@diyaf/shared';
import { z } from 'zod';

type Json = Record<string, unknown>;

/** Keywords OpenAI strict mode does not accept (the server re-validates with zod anyway). */
const STRIPPED = new Set(['$schema', 'minLength', 'maxLength', 'default', 'examples']);

function strictify(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictify);
  if (!node || typeof node !== 'object') return node;
  const src = node as Json;
  const out: Json = {};
  for (const [k, v] of Object.entries(src)) {
    if (STRIPPED.has(k)) continue;
    out[k] = k === 'properties' ? mapProps(v as Json) : strictify(v);
  }
  if (out.type === 'object' && out.properties && typeof out.properties === 'object') {
    out.required = Object.keys(out.properties as Json);
    out.additionalProperties = false;
  }
  return out;
}

function mapProps(props: Json): Json {
  return Object.fromEntries(Object.entries(props).map(([k, v]) => [k, strictify(v)]));
}

/**
 * zod schema → strict-mode JSON Schema (§21.3): every property required, additionalProperties
 * false, optional values as null unions, no `$schema`/length keywords. The zod schema stays the
 * authority; this is only the hint sent to the model.
 */
export function toStrictJsonSchema(schema: z.ZodType): JsonSchemaObject {
  return strictify(z.toJSONSchema(schema, { io: 'input' })) as JsonSchemaObject;
}

const memo = new Map<AiToolName, JsonSchemaObject>();

/** Memoised per tool: the schema bytes are part of the cached prompt prefix and must be stable. */
export function toStrictToolJsonSchema(name: AiToolName): JsonSchemaObject {
  let s = memo.get(name);
  if (!s) {
    s = toStrictJsonSchema(AI_TOOL_ARGS[name]);
    memo.set(name, s);
  }
  return s;
}
