import type { Remotes, ScopedExternals, SharedExternals } from 'lib/core/1.domain';
import { STORAGE_KEYS, type CacheState } from 'lib/core/2.app/config/storage.contract';

// What a page committed, as one document: tests that care about the stored state rather than its keys read it
// through here, so a change of the stored layout changes this file and not every reader. A section nothing
// wrote is null, and no marks are `[]`.
export type StoredState = {
  version: string | undefined;
  undecidedScopes: string[];
  remotes: Remotes | null;
  scoped: ScopedExternals | null;
  shared: SharedExternals | null;
};

type RawStorage = {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
  remove: (key: string) => void;
};

// Every built-in storage holds JSON text; the specs' mock storages hold objects, which are copied so a later
// page cannot change them.
const parsed = (raw: unknown): unknown =>
  (typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw)) ?? null;

export const readStored = (storage: Pick<RawStorage, 'get'>): StoredState => {
  const section = <T>(key: string) => parsed(storage.get(key)) as T | null;
  const state = section<Partial<CacheState>>(STORAGE_KEYS.cacheState);
  return {
    version: state?.version,
    undecidedScopes: state?.undecidedScopes ?? [],
    remotes: section(STORAGE_KEYS.remotes),
    scoped: section(STORAGE_KEYS.scopedExternals),
    shared: section(STORAGE_KEYS.sharedExternals),
  };
};

// Stamps the stored cache as another orchestrator version would have, or (`null`) as a page that finds no stamp.
export const restamp = (storage: RawStorage, version: string | null): void => {
  if (version === null) return storage.remove(STORAGE_KEYS.cacheState);
  const state = parsed(storage.get(STORAGE_KEYS.cacheState)) as object | null;
  storage.set(STORAGE_KEYS.cacheState, { ...state, version });
};

export const onGlobalThis = (namespace: string): RawStorage => {
  const namespaceObject = () =>
    (globalThis as unknown as Record<string, Record<string, unknown> | undefined>)[namespace];
  return {
    get: key => namespaceObject()?.[key],
    set: (key, value) => {
      (globalThis as unknown as Record<string, Record<string, unknown>>)[namespace] ??= {};
      namespaceObject()![key] = JSON.stringify(value);
    },
    remove: key => void delete namespaceObject()?.[key],
  };
};

export const onWebStorage = (storage: Storage, namespace: string): RawStorage => ({
  get: key => storage.getItem(`${namespace}.${key}`),
  set: (key, value) => storage.setItem(`${namespace}.${key}`, JSON.stringify(value)),
  remove: key => storage.removeItem(`${namespace}.${key}`),
});
