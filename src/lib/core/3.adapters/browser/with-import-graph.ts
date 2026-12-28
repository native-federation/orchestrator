import type { ConfigContract } from 'lib/core/2.app/config/config.contract';
import type { DrivingContract } from 'lib/core/2.app/driving-ports/driving.contract';
import type {
  ImportGraphSource,
  ImportMap,
  NFImportGraph,
  NFImportGraphState,
  Remotes,
  SharedExternals,
} from 'lib/core/1.domain';
import {
  createSpecifierResolver,
  type GivenMap,
} from 'lib/core/1.domain/import-map/resolve-specifier';
import { cloneEntry } from 'lib/utils/clone-entry';

// A thrown value can throw again when it is read as text.
const textOf = (error: unknown): string => {
  try {
    return String((error as Error).message || error) || 'Error';
  } catch {
    return 'Error';
  }
};

// Remembers what this page is told, since the stored state can't always tell which copy a runtime load runs.
export const withImportGraph = (
  { devtools: { loadImportGraphFn }, exposeImportGraph }: ConfigContract,
  adapters: DrivingContract
): DrivingContract => {
  if (!loadImportGraphFn || !exposeImportGraph || !globalThis.document) return adapters;

  const { browser, remoteInfoRepo, scopedExternalsRepo, sharedExternalsRepo } = adapters;
  const given: (GivenMap & { remotes: Remotes })[] = [];
  let state: NFImportGraphState | undefined;

  const createSource = (): ImportGraphSource => {
    const source = cloneEntry('importGraph', {
      remotes: remoteInfoRepo.getAll(),
      scoped: scopedExternalsRepo.getAll(),
      shared: Object.fromEntries(
        sharedExternalsRepo
          .getScopes({ includeGlobal: true })
          .map(scope => [scope, sharedExternalsRepo.getFromScope(scope)])
      ) as SharedExternals,
    });
    for (const [name, remote] of Object.entries(source.remotes)) {
      // A relative url means what it meant when its remote reached the page: a route change moves the base.
      const base =
        given.find(({ remotes }) => remotes[name]?.scopeUrl === remote.scopeUrl)?.base ??
        document.baseURI;
      remote.scopeUrl = new URL(remote.scopeUrl || '/', base).href;
      remote.remoteEntryUrl = new URL(remote.remoteEntryUrl, base).href;
    }
    return { ...source, resolve: createSpecifierResolver(given) };
  };

  const loadImportGraph = async (): Promise<NFImportGraph> => {
    // Each call edits its own object, so an older one that ends later changes nothing.
    const own: NFImportGraphState = { status: 'loading', startedAt: Date.now() };
    state = own;
    try {
      const graph = await loadImportGraphFn(createSource());
      Object.assign(own, { graph: structuredClone(graph), status: 'done' });
      return graph;
    } catch (error) {
      Object.assign(own, { error: textOf(error), status: 'failed' });
      throw error;
    }
  };

  const setImportMapFn = (importMap: ImportMap, opts?: { override?: boolean }) => {
    const added = browser.setImportMapFn(importMap, opts);
    given.push({ importMap, base: document.baseURI, remotes: { ...remoteInfoRepo.getAll() } });
    if (given.length === 1)
      exposeImportGraph({ loadImportGraph, importGraphState: () => structuredClone(state) });
    return added;
  };

  // Called on the port itself: a host's port may be a class with private fields.
  return {
    ...adapters,
    browser: {
      setImportMapFn,
      importModule: url => browser.importModule(url),
      preloadModules: browser.preloadModules && (urls => browser.preloadModules!(urls)),
    },
  };
};
