import type { ImportMap } from 'lib/core/1.domain/import-map/import-map.contract';

// Told of every import map the page got; that of init publishes the functions.
export type ForExposingImportGraph = (importMap: ImportMap, opts?: { publish?: boolean }) => void;
