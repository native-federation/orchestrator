import type { NFImportGraph, NFImportGraphState } from 'lib/core/1.domain';

// `set` stores a copy and `get` returns a fresh one: a repository's uncommitted edits must never reach storage.
type StorageEntry<TValue> = {
  set: (value: TValue) => StorageEntry<TValue>;
  get: () => TValue | undefined;
  clear: () => StorageEntry<TValue>;
};

type StorageEntryKey = number | symbol | string;

type StorageType = 'globalThis' | 'localStorage' | 'sessionStorage' | 'custom';

// `type` is only read to describe the storage on globalThis.__NF_ORCHESTRATOR__; untagged creators report 'custom'.
type StorageEntryCreator = {
  (namespace: string): StorageEntryHandler;
  type?: StorageType;
};

// Permanent: a shipped key can never be renamed or removed, so new cross-page state becomes a field of it.
const CACHE_KEY = 'cache';

type StorageKey = typeof CACHE_KEY;

type StorageEntryHandler = <TValue>(key: string, initialValue: TValue) => StorageEntry<TValue>;

type ImportGraphFunctions = {
  // Fetches the import graph of every stored remote, on every call.
  loadImportGraph: () => Promise<NFImportGraph>;
  // A copy of the state of the call that started last, undefined before the first one.
  importGraphState: () => NFImportGraphState | undefined;
};

type StorageConfig = {
  storage: StorageEntryHandler;
  clearStorage: boolean;
  // Absent when the state is not exposed.
  publishImportGraph?: (functions: ImportGraphFunctions) => void;
};

type StorageOptions = {
  storage?: StorageEntryCreator;
  clearStorage?: boolean;
  storageNamespace?: string;
  /** @deprecated Use `devtools.exposeState`. */
  exposeStorageGetter?: boolean;
};

export {
  ImportGraphFunctions,
  StorageEntry,
  StorageEntryKey,
  StorageEntryHandler,
  StorageConfig,
  StorageOptions,
  StorageEntryCreator,
  StorageType,
  StorageKey,
  CACHE_KEY,
};
