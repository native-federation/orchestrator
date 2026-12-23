import type { StorageEntryCreator } from 'lib/core/2.app/config/storage.contract';
import { createJsonEntry } from './json-text';

const globalThisStorageEntry: StorageEntryCreator =
  (namespace: string) =>
  <TValue>(key: string, initialValue: TValue) => {
    const root = globalThis as unknown as Record<string, Record<string, string>>;
    const storage = (root[namespace] ??= {});

    return createJsonEntry(key, initialValue, {
      read: () => storage[key],
      write: text => void (storage[key] = text),
    });
  };

globalThisStorageEntry.type = 'globalThis';
Object.freeze(globalThisStorageEntry);

export { globalThisStorageEntry };
