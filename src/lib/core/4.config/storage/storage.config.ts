import {
  CACHE_KEY,
  type StorageConfig,
  type StorageEntry,
  type StorageEntryHandler,
  type StorageOptions,
} from 'lib/core/2.app/config/storage.contract';
import type { LogHandler } from 'lib/core/2.app/config/log.contract';
import { cloneEntry } from 'lib/utils/clone-entry';
import { globalThisStorageEntry } from './global-this.storage';
import { jsonTextOf } from './json-text';
import { publishStorageInfo } from './publish-storage-info';

// Reads the storage once per key and then answers from what this page last read or wrote: another tab may write the
// same key, but this page's import map only fits its own state. After one failed write the page stops persisting, and
// the next page starts cold, as the warning says.
const guardWrites = (storage: StorageEntryHandler, log: LogHandler) => {
  let failed = false;
  // JSON text, so every read is a fresh copy. `undefined`: the storage held nothing.
  const memory = new Map<string, string | undefined>();

  const persist = (key: string, write: () => void): void => {
    if (failed) return;
    try {
      write();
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
  };

  const guarded: StorageEntryHandler = <TValue>(key: string, initialValue: TValue) => {
    const inner = storage(key, initialValue);
    const text = jsonTextOf(inner);

    const parse = (raw: string | undefined): TValue =>
      raw === undefined ? cloneEntry(key, initialValue) : JSON.parse(raw);

    const entry: StorageEntry<TValue> = {
      get: () => {
        if (memory.has(key)) return parse(memory.get(key));
        if (!text) {
          const value = inner.get();
          memory.set(key, JSON.stringify(value ?? undefined));
          return value;
        }
        const raw = text.read() || undefined;
        const value = parse(raw);
        memory.set(key, raw);
        return value;
      },
      set: value => {
        const raw = JSON.stringify(value);
        persist(key, () => (text ? text.write(raw) : void inner.set(value)));
        memory.set(key, raw);
        return entry;
      },
      clear: () => {
        persist(key, () => void inner.clear());
        memory.set(key, JSON.stringify(initialValue));
        return entry;
      },
    };
    return entry;
  };

  // For the published getter: a second init on the page has its own `memory`, so only the storage is up to date.
  const live: StorageEntryHandler = (key, initialValue) =>
    (failed ? guarded : storage)(key, initialValue);

  return { guarded, live };
};

export const createStorageConfig = (
  override: StorageOptions,
  log: LogHandler,
  enableDevtools = true
): StorageConfig => {
  const creator = override.storage ?? globalThisStorageEntry;
  const namespace = override.storageNamespace ?? '__NATIVE_FEDERATION__';
  const { guarded, live } = guardWrites(creator(namespace), log);
  if (enableDevtools) {
    publishStorageInfo({
      type: creator.type ?? 'custom',
      namespace,
      storage: live,
      exposeGetter: override.exposeStorageGetter ?? true,
    });
  }
  return { storage: guarded, clearStorage: override.clearStorage ?? false };
};
