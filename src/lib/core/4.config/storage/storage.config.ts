import {
  CACHE_KEY,
  type StorageConfig,
  type StorageEntry,
  type StorageEntryHandler,
  type StorageOptions,
} from 'lib/core/2.app/config/storage.contract';
import type { LogHandler } from 'lib/core/2.app/config/log.contract';
import { globalThisStorageEntry } from './global-this.storage';
import { publishStorageInfo } from './publish-storage-info';

// After one failed write the page stops persisting and keeps every later write in memory: the next page starts
// cold, as the warning says, and a rollback reads this page's last commit.
const guardWrites = (storage: StorageEntryHandler, log: LogHandler): StorageEntryHandler => {
  let failed = false;
  // JSON text, as the built-in storages keep it, so a value reads back the same whether or not its write failed.
  const memory = new Map<string, string | undefined>();

  const write = (key: string, value: unknown, persist: () => void): void => {
    if (!failed) {
      try {
        persist();
        return;
      } catch (error) {
        failed = true;
        try {
          // Replaces the stale cache with the smallest value, which frees its quota; the next page starts cold.
          storage(CACHE_KEY, null).set(null);
        } catch {
          /* the next page may inherit the broken cache */
        }
        log.warn(
          5,
          `Could not save '${key}' to storage; this page runs from memory and the next page starts without a cache.`,
          error
        );
      }
    }
    memory.set(key, JSON.stringify(value));
  };

  return <TValue>(key: string, initialValue: TValue) => {
    const inner = storage(key, initialValue);
    const entry: StorageEntry<TValue> = {
      get: () => {
        if (!memory.has(key)) return inner.get();
        const raw = memory.get(key);
        return raw === undefined ? (raw as TValue) : JSON.parse(raw);
      },
      set: value => {
        write(key, value, () => void inner.set(value));
        return entry;
      },
      clear: () => {
        write(key, initialValue, () => void inner.clear());
        return entry;
      },
    };
    return entry;
  };
};

export const createStorageConfig = (
  override: StorageOptions,
  log: LogHandler,
  enableDevtools = true,
  exposeState = true
): StorageConfig => {
  const creator = override.storage ?? globalThisStorageEntry;
  const namespace = override.storageNamespace ?? '__NATIVE_FEDERATION__';
  const storage = guardWrites(creator(namespace), log);
  const publishImportGraph = enableDevtools
    ? publishStorageInfo({
        type: creator.type ?? 'custom',
        namespace,
        storage,
        exposeGetter: exposeState && (override.exposeStorageGetter ?? true),
      })
    : undefined;
  return { storage, clearStorage: override.clearStorage ?? false, publishImportGraph };
};
