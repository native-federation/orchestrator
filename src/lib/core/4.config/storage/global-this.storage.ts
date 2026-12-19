import { cloneEntry } from 'lib/utils/clone-entry';
import {
  type StorageEntryCreator,
  type StorageEntry,
} from 'lib/core/2.app/config/storage.contract';

const globalThisStorageEntry: StorageEntryCreator =
  (namespace: string) =>
  <TValue>(key: string, initialValue: TValue) => {
    if (!(globalThis as unknown as { [namespace]: unknown })[namespace]) {
      (globalThis as unknown as { [namespace]: unknown })[namespace] = {};
    }

    const storage = (globalThis as unknown as { [namespace]: Record<string, unknown> })[namespace]!;

    const entry: StorageEntry<TValue> = {
      get(): TValue {
        if (!(key in storage)) return cloneEntry(key, initialValue);
        const raw = storage[key];
        // Another orchestrator build on the page may have left an object under the same key.
        return typeof raw === 'string' ? JSON.parse(raw) : cloneEntry(key, raw as TValue);
      },
      set(value: TValue): StorageEntry<TValue> {
        storage[key] = JSON.stringify(value);
        return entry;
      },
      clear(): StorageEntry<TValue> {
        storage[key] = JSON.stringify(initialValue);
        return this;
      },
    };

    return entry;
  };

globalThisStorageEntry.type = 'globalThis';
Object.freeze(globalThisStorageEntry);

export { globalThisStorageEntry };
