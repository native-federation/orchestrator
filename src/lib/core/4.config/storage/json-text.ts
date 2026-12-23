import type { StorageEntry, StorageEntryKey } from 'lib/core/2.app/config/storage.contract';
import { cloneEntry } from 'lib/utils/clone-entry';

type JsonText = {
  read: () => string | null | undefined;
  write: (text: string) => void;
};

// `Symbol.for`: `/options` exports the built-in storages from another bundle than the one that reads this.
const JSON_TEXT = Symbol.for('@softarc/native-federation-orchestrator/json-text');

const createJsonEntry = <TValue>(
  key: StorageEntryKey,
  initialValue: TValue,
  text: JsonText
): StorageEntry<TValue> => {
  const entry: StorageEntry<TValue> = {
    get: () => {
      const raw = text.read();
      return raw ? JSON.parse(raw) : cloneEntry(key, initialValue);
    },
    set: value => {
      text.write(JSON.stringify(value));
      return entry;
    },
    clear: () => {
      text.write(JSON.stringify(initialValue));
      return entry;
    },
  };
  return Object.defineProperty(entry, JSON_TEXT, { value: { ...text, own: { ...entry } } });
};

// Undefined for an entry somebody wrapped or patched: going around its own `get` or `set` would skip their code.
const jsonTextOf = <TValue>(entry: StorageEntry<TValue>): JsonText | undefined => {
  const text = (
    entry as {
      [JSON_TEXT]?: JsonText & { own: Pick<StorageEntry<TValue>, 'get' | 'set' | 'clear'> };
    }
  )[JSON_TEXT];
  if (!text) return undefined;
  const { own } = text;
  const untouched = entry.get === own.get && entry.set === own.set && entry.clear === own.clear;
  return untouched ? text : undefined;
};

export { createJsonEntry, jsonTextOf };
