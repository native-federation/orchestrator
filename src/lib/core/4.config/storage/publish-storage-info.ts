import type {
  NFOrchestratorGlobal,
  NFOrchestratorStorageInfo,
} from 'lib/core/2.app/config/orchestrator-global.contract';
import {
  CACHE_KEY,
  type StorageConfig,
  type StorageEntryHandler,
  type StorageKey,
  type StorageType,
} from 'lib/core/2.app/config/storage.contract';
import { cloneEntry } from 'lib/utils/clone-entry';
import { ORCHESTRATOR_VERSION } from 'lib/core/2.app/config/orchestrator-version';

const KEYS: readonly StorageKey[] = Object.freeze([CACHE_KEY]);

const isStorageKey = (key: string): key is StorageKey => key === CACHE_KEY;

type StorageInfoOptions = {
  type: StorageType;
  namespace: string;
  storage: StorageEntryHandler;
  exposeGetter: boolean;
};

const createStorageInfo = ({
  type,
  namespace,
  storage,
  exposeGetter,
}: StorageInfoOptions): NFOrchestratorStorageInfo => {
  const info: NFOrchestratorStorageInfo = {
    version: ORCHESTRATOR_VERSION,
    type,
    namespace,
    keys: KEYS,
  };
  if (!exposeGetter) return Object.freeze(info);

  return Object.freeze({
    ...info,
    // Cloned again because custom storages may hand out live references.
    get: (key: string) =>
      isStorageKey(key) ? cloneEntry(key, storage(key, undefined).get()) : undefined,
  });
};

// Replaced (not mutated) so earlier namespaces survive while the published object stays frozen.
// Diagnostic only: a locked-down or foreign global must never break init, so failures are swallowed.
const publish = (info: NFOrchestratorStorageInfo, replaced?: NFOrchestratorStorageInfo): void => {
  try {
    const storage = globalThis.__NF_ORCHESTRATOR__?.storage;
    // A later init in the namespace has taken over.
    if (replaced && storage?.[info.namespace] !== replaced) return;
    globalThis.__NF_ORCHESTRATOR__ = Object.freeze<NFOrchestratorGlobal>({
      storage: Object.freeze({ ...storage, [info.namespace]: info }),
    });
  } catch {
    /* the global is not writable */
  }
};

export const publishStorageInfo = (
  options: StorageInfoOptions
): StorageConfig['publishImportGraph'] => {
  const info = createStorageInfo(options);
  publish(info);
  if (!options.exposeGetter) return undefined;

  let published = info;
  return functions => {
    const replaced = published;
    published = Object.freeze({ ...info, ...functions });
    publish(published, replaced);
  };
};
