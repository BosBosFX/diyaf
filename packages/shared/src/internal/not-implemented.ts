/**
 * Stub marker for M2.0 contracts. Not exported from the barrel. Implementers replace every call;
 * `grep -r "notImplemented(" packages/shared/src` must be empty when M2.1/M2.2 are done.
 */
export function notImplemented(task: string, ..._args: unknown[]): never {
  throw new Error(`not implemented: ${task}`);
}
