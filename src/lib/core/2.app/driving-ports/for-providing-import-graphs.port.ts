import type { GraphFile } from 'lib/core/1.domain/import-graph/build-import-graph';

export type ForProvidingImportGraphs = {
  /** What a relative url means at this moment. */
  baseUrl: () => string;
  /** By url. A graph that can't be read is an answer too, so this never rejects. */
  provide: (urls: string[]) => Promise<Record<string, GraphFile>>;
};
