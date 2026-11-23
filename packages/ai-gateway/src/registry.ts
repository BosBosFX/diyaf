import type { AdapterInfo, AdapterKind, ProviderAdapter, ProviderRegistry } from './types';

export function createProviderRegistry(adapters: ProviderAdapter[] = []): ProviderRegistry {
  const map = new Map<AdapterKind, ProviderAdapter>();
  const registry: ProviderRegistry = {
    register(adapter) {
      if (map.has(adapter.info.kind))
        throw new Error(`adapter already registered: ${adapter.info.kind}`);
      map.set(adapter.info.kind, adapter);
    },
    get: (kind) => map.get(kind),
    list: (): AdapterInfo[] => [...map.values()].map((a) => ({ ...a.info })),
  };
  for (const a of adapters) registry.register(a);
  return registry;
}
