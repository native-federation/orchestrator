import type { NFImportGraph, NFImportGraphState, SharedExternals } from 'lib/core/1.domain';
import {
  buildImportGraph,
  graphUrlOf,
  type StoredPage,
} from 'lib/core/1.domain/import-graph/build-import-graph';
import {
  createSpecifierResolver,
  parseUrl,
  type GivenMap,
} from 'lib/core/1.domain/import-map/resolve-specifier';
import type { ConfigContract } from '../config/config.contract';
import type { ForExposingImportGraph } from '../driver-ports/init/for-exposing-import-graph.port';
import type { DrivingContract } from '../driving-ports/driving.contract';

// Remembers the maps the page got, since the stored state can't always tell which copy a runtime load runs.
export function createExposeImportGraph(
  { devtools, publishImportGraph }: Pick<ConfigContract, 'devtools' | 'publishImportGraph'>,
  ports: Pick<
    DrivingContract,
    'importGraphProvider' | 'remoteInfoRepo' | 'scopedExternalsRepo' | 'sharedExternalsRepo'
  >
): ForExposingImportGraph {
  const { importGraphProvider: provider, sharedExternalsRepo } = ports;
  if (!devtools.importGraph || !provider || !publishImportGraph) return () => undefined;

  const given: GivenMap[] = [];
  // A relative url means what it meant when its remote reached the page: a route change moves the base.
  const bases = new Map<string, string | undefined>();
  const keyOf = (name: string, scopeUrl: string) => JSON.stringify([name, scopeUrl]);
  let state: NFImportGraphState | undefined;

  // A host's provider can throw, and must not break init.
  const baseUrl = (): string | undefined => {
    try {
      return provider.baseUrl();
    } catch {
      return undefined;
    }
  };

  // A copy, since a runtime load can change the page while the graphs are fetched.
  const readPage = (): StoredPage => {
    const page = structuredClone({
      remotes: ports.remoteInfoRepo.getAll(),
      scoped: ports.scopedExternalsRepo.getAll(),
      shared: Object.fromEntries(
        sharedExternalsRepo
          .getScopes({ includeGlobal: true })
          .map(scope => [scope, sharedExternalsRepo.getFromScope(scope)])
      ) as SharedExternals,
    });
    for (const [name, remote] of Object.entries(page.remotes)) {
      const base = bases.get(keyOf(name, remote.scopeUrl)) ?? baseUrl();
      // An empty scope is the root of the host, as in the import map.
      remote.scopeUrl = parseUrl(remote.scopeUrl || '/', base) ?? remote.scopeUrl;
      remote.remoteEntryUrl = parseUrl(remote.remoteEntryUrl, base) ?? remote.remoteEntryUrl;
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

  return (importMap, { publish = false } = {}) => {
    const base = baseUrl();
    given.push({ importMap, base });
    for (const [name, { scopeUrl }] of Object.entries(ports.remoteInfoRepo.getAll())) {
      const key = keyOf(name, scopeUrl);
      if (!bases.has(key)) bases.set(key, base);
    }
    if (publish)
      publishImportGraph({ loadImportGraph, importGraphState: () => structuredClone(state) });
  };
}
