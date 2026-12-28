import type { FetchedGraph } from 'lib/core/1.domain/import-graph/import-graph.contract';
import type { ForProvidingImportGraphs } from 'lib/core/2.app/driving-ports/for-providing-import-graphs.port';

const TIMEOUT_MS = 10_000;

const createImportGraphProvider = (): ForProvidingImportGraphs => {
  const read = async (url: string, signal: AbortSignal): Promise<FetchedGraph> => {
    try {
      const response = await fetch(url, { cache: 'no-cache', signal });
      if (!response.ok) return { missing: { reason: 'http', status: response.status } };
      return { text: await response.text() };
    } catch {
      return { missing: { reason: signal.aborted ? 'timeout' : 'network' } };
    }
  };

  return {
    baseUrl: () => document.baseURI,
    provide: async urls => {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      return Object.fromEntries(
        await Promise.all(urls.map(async url => [url, await read(url, signal)] as const))
      );
    },
  };
};

export { createImportGraphProvider };
