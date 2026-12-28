import type { ImportMap } from 'lib/core/1.domain/import-map/import-map.contract';

// Told of every import map the page got; the first one publishes the functions.
export type ForExposingImportGraph = (importMap: ImportMap) => void;
