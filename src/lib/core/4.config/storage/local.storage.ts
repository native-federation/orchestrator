import type { StorageEntryCreator } from 'lib/core/2.app/config/storage.contract';
import { createJsonEntry } from './json-text';

const localStorageEntry: StorageEntryCreator =
  (namespace: string) =>
  <TValue>(key: string, initialValue: TValue) =>
    createJsonEntry(key, initialValue, {
      read: () => localStorage.getItem(`${namespace}.${key}`),
      write: text => localStorage.setItem(`${namespace}.${key}`, text),
    });

localStorageEntry.type = 'localStorage';
Object.freeze(localStorageEntry);

export { localStorageEntry };
