import type { StorageEntryCreator } from 'lib/core/2.app/config/storage.contract';
import { createJsonEntry } from './json-text';

const sessionStorageEntry: StorageEntryCreator =
  (namespace: string) =>
  <TValue>(key: string, initialValue: TValue) =>
    createJsonEntry(key, initialValue, {
      read: () => sessionStorage.getItem(`${namespace}.${key}`),
      write: text => sessionStorage.setItem(`${namespace}.${key}`, text),
    });

sessionStorageEntry.type = 'sessionStorage';
Object.freeze(sessionStorageEntry);

export { sessionStorageEntry };
