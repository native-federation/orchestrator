import type { StorageEntryCreator, StorageEntry } from 'lib/core/2.app/config/storage.contract';
import { cloneEntry } from 'lib/utils/clone-entry';

const localStorageEntry: StorageEntryCreator =
  (namespace: string) =>
  <TValue>(key: string, initialValue: TValue) => {
    const name = `${namespace}.${key}`;
    // Read once: a rollback reads again and must not find another tab's later save.
    let own: string | null | undefined;
    const entry: StorageEntry<TValue> = {
      get() {
        if (own === undefined) own = localStorage.getItem(name);
        return own ? JSON.parse(own) : cloneEntry(key, initialValue);
      },
      set(value: TValue): StorageEntry<TValue> {
        const text = JSON.stringify(value);
        localStorage.setItem(name, text);
        own = text;
        return entry;
      },
      clear(): StorageEntry<TValue> {
        return entry.set(initialValue);
      },
    };
    return entry;
  };

localStorageEntry.type = 'localStorage';
Object.freeze(localStorageEntry);

export { localStorageEntry };
