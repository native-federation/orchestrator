import type { NFImportGraph, NFImportGraphState } from 'lib/core/1.domain';
import type { StorageKey, StorageType } from './storage.contract';

type ImportGraphFunctions = {
  // Fetches the import graph of every stored remote, on every call.
  loadImportGraph: () => Promise<NFImportGraph>;
  // A copy of the state of the call that started last, undefined before the first one.
  importGraphState: () => NFImportGraphState | undefined;
};

type NFOrchestratorStorageInfo = Readonly<{
  version: string;
  type: StorageType;
  namespace: string;
  keys: readonly StorageKey[];
  // Returns a copy of the committed value, undefined for unknown keys. Absent when the host opted out.
  get?: (key: string) => unknown;
}> &
  // Absent without `devtools.loadImportGraphFn`, when the host opted out, and before the first import map.
  Readonly<Partial<ImportGraphFunctions>>;

type NFOrchestratorGlobal = Readonly<{
  storage: Readonly<Record<string, NFOrchestratorStorageInfo>>;
}>;

declare global {
  var __NF_ORCHESTRATOR__: NFOrchestratorGlobal | undefined;
}

export { ImportGraphFunctions, NFOrchestratorGlobal, NFOrchestratorStorageInfo };
