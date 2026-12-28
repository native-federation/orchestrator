import type {
  NFImportGraph,
  NFImportGraphState,
  Remotes,
  SharedExternals,
} from 'lib/core/1.domain';
import {
  buildImportGraph,
  graphUrlOf,
  type StoredPage,
} from 'lib/core/1.domain/import-graph/build-import-graph';
import {
  createSpecifierResolver,
  type GivenMap,
} from 'lib/core/1.domain/import-map/resolve-specifier';
import { cloneEntry } from 'lib/utils/clone-entry';
import type { StorageConfig } from '../config/storage.contract';
import type { ForExposingImportGraph } from '../driver-ports/init/for-exposing-import-graph.port';
import type { DrivingContract } from '../driving-ports/driving.contract';

// Remembers the maps the page got, since the stored state can't always tell which copy a runtime load runs.
export function createExposeImportGraph(
  { exposeImportGraph }: Pick<StorageConfig, 'exposeImportGraph'>,
  ports: Pick<
    DrivingContract,
    'importGraphProvider' | 'remoteInfoRepo' | 'scopedExternalsRepo' | 'sharedExternalsRepo'
  >
): ForExposingImportGraph {
  const { importGraphProvider: provider, sharedExternalsRepo } = ports;
  if (!provider || !exposeImportGraph) return () => undefined;

  const given: (GivenMap & { remotes: Remotes })[] = [];
  let state: NFImportGraphState | undefined;

  // A copy, since a runtime load can change the page while the graphs are fetched.
  const readPage = (): StoredPage => {
    const page = cloneEntry('importGraph', {
      remotes: ports.remoteInfoRepo.getAll(),
      scoped: ports.scopedExternalsRepo.getAll(),
      shared: Object.fromEntries(
        sharedExternalsRepo
          .getScopes({ includeGlobal: true })
          .map(scope => [scope, sharedExternalsRepo.getFromScope(scope)])
      ) as SharedExternals,
    });
    for (const [name, remote] of Object.entries(page.remotes)) {
      // A relative url means what it meant when its remote reached the page: a route change moves the base.
      const base =
        given.find(({ remotes }) => remotes[name]?.scopeUrl === remote.scopeUrl)?.base ??
        provider.baseUrl();
      remote.scopeUrl = new URL(remote.scopeUrl || '/', base).href;
      remote.remoteEntryUrl = new URL(remote.remoteEntryUrl, base).href;
    }
    return page;
  };

  const loadImportGraph = async (): Promise<NFImportGraph> => {
    // Each call edits its own object, so an older one that ends later changes nothing.
    const own: NFImportGraphState = { status: 'loading', startedAt: Date.now() };
    state = own;
    try {
      const page = readPage();
      const resolve = createSpecifierResolver(given);
      const urls = Object.values(page.remotes).flatMap(remote => graphUrlOf(remote) ?? []);
      const graph = buildImportGraph(page, resolve, await provider.provide([...new Set(urls)]));
      Object.assign(own, { graph: structuredClone(graph), status: 'done' });
      return graph;
    } catch (error) {
      Object.assign(own, { error: String(error), status: 'failed' });
      throw error;
    }
  };

  return importMap => {
    given.push({
      importMap,
      base: provider.baseUrl(),
      remotes: { ...ports.remoteInfoRepo.getAll() },
    });
    if (given.length === 1)
      exposeImportGraph({ loadImportGraph, importGraphState: () => structuredClone(state) });
  };
}
