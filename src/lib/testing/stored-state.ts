import {
  GLOBAL_SCOPE,
  type Remotes,
  type ScopedExternals,
  type SharedExternals,
} from 'lib/core/1.domain';
import { CACHE_KEY } from 'lib/core/2.app/config/storage.contract';
import type { CacheDocument } from 'lib/core/3.adapters/storage/cache.store';
import { ORCHESTRATOR_VERSION } from 'lib/core/2.app/config/orchestrator-version';

// What a page committed: tests that care about the stored state rather than its layout read it through here, so
// a change of the stored layout changes this file and not every reader. Without a document every section is
// null, and no marks are `[]`.
export type StoredState = {
  version: string | undefined;
  undecidedScopes: string[];
  remotes: Remotes | null;
  scoped: ScopedExternals | null;
  shared: SharedExternals | null;
};

// A document this orchestrator version would have stored, for a spec to seed.
export const cacheDocument = (fields: Partial<CacheDocument> = {}): CacheDocument => ({
  version: ORCHESTRATOR_VERSION,
  undecidedScopes: [],
  remotes: {},
  scoped: {},
  shared: { [GLOBAL_SCOPE]: {} },
  ...fields,
});

type RawStorage = {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
};

// Every built-in storage holds JSON text; the specs' mock storages hold objects, which are copied so a later
// page cannot change them.
const parsed = (raw: unknown): unknown =>
  (typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw)) ?? null;

const storedDocument = (storage: Pick<RawStorage, 'get'>) =>
  parsed(storage.get(CACHE_KEY)) as Partial<CacheDocument> | null;

export const readStored = (storage: Pick<RawStorage, 'get'>): StoredState => {
  const doc = storedDocument(storage);
  return {
    version: doc?.version,
    undecidedScopes: doc?.undecidedScopes ?? [],
    remotes: doc?.remotes ?? null,
    scoped: doc?.scoped ?? null,
    shared: doc?.shared ?? null,
  };
};

// Stamps the stored cache as another orchestrator version would have, or (`null`) as a page that finds no stamp.
export const restamp = (storage: RawStorage, version: string | null): void => {
  const { version: _, ...doc } = storedDocument(storage) ?? {};
  storage.set(CACHE_KEY, version === null ? doc : { ...doc, version });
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
  };
};

export const onWebStorage = (storage: Storage, namespace: string): RawStorage => ({
  get: key => storage.getItem(`${namespace}.${key}`),
  set: (key, value) => storage.setItem(`${namespace}.${key}`, JSON.stringify(value)),
});
