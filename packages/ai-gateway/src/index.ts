/*
 * @diyaf/ai-gateway barrel (ARCHITECTURE §21.1): the contract types, the four factories and the
 * AdapterFailure helpers. Nothing else is public; deep imports are forbidden by ESLint.
 */
export * from './types';
export { createProviderRegistry } from './registry';
export { createAiGateway } from './gateway';
export { createOpenAiAdapter } from './adapters/openai';
export type { OpenAiAdapterOptions, OpenAiClientLike } from './adapters/openai';
export { createFakeAdapter } from './adapters/fake';
export { createAdapterFailure, isAdapterFailure, FIXED_MESSAGES } from './errors';
