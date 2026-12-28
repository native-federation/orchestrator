import type { FetchedGraph } from 'lib/core/1.domain/import-graph/import-graph.contract';

export type ForProvidingImportGraphs = {
  /** What a relative url means at this moment. */
  baseUrl: () => string;
  /** By url. A graph that can't be read is an answer too, so this never rejects. */
  provide: (urls: string[]) => Promise<Record<string, FetchedGraph>>;
};
