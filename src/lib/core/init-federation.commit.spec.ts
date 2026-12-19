import { initFederation } from './init-federation';
import { sessionStorageEntry } from './4.config/storage';
import { mockManifest } from 'lib/testing/domain/manifest.mock';
import {
  mockRemoteEntry_HOST,
  mockRemoteEntry_MFE1,
  mockRemoteEntry_MFE2,
} from 'lib/testing/domain/remote-entry/remote-entry.mock';
import { mockScopeUrl_MFE1 } from 'lib/testing/domain/scope-url.mock';
import { parseCache } from './3.adapters/storage/cache.store';
import { onWebStorage, restamp } from 'lib/testing/stored-state';

describe('initFederation (storage commits)', () => {
  let setItem: ReturnType<typeof vi.spyOn<Storage, 'setItem'>>;
  let fetches: number;

  const remoteEntries = [mockRemoteEntry_MFE1(), mockRemoteEntry_MFE2(), mockRemoteEntry_HOST()];

  const init = (namespace: string) =>
    initFederation(mockManifest(), {
      storage: sessionStorageEntry,
      storageNamespace: namespace,
      setImportMapFn: async importMap => importMap,
      loadModuleFn: async () => ({}),
    });

  const storageSnapshot = () =>
    Object.fromEntries(
      Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i)!).map(key => [
        key,
        sessionStorage.getItem(key),
      ])
    );

  beforeEach(() => {
    sessionStorage.clear();
    fetches = 0;
    globalThis.fetch = vi.fn(async (url: unknown) => {
      fetches++;
      const entry = remoteEntries.find(e => e.url === String(url));
      if (!entry) throw new Error(`No remoteEntry fixture for ${url}`);
      return { ok: true, json: async () => entry } as Response;
    });
    setItem = vi.spyOn(Storage.prototype, 'setItem');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const writtenKeys = () => setItem.mock.calls.map(([key]) => key);
  const storedCache = (namespace: string) =>
    parseCache(JSON.parse(sessionStorage.getItem(`${namespace}.cache`)!));

  it('should write the cache exactly once on a cold init', async () => {
    await init('cold');

    expect(writtenKeys()).toEqual(['cold.cache']);
  });

  // Dropped at startup, so it is written once more when the init commits.
  it('should replace a cache stamped by another version, and store a valid one', async () => {
    await init('stale');
    restamp(onWebStorage(sessionStorage, 'stale'), '0.0.1');
    setItem.mockClear();
    fetches = 0;

    await init('stale');

    expect(fetches).toBe(Object.keys(mockManifest()).length);
    expect(writtenKeys()).toEqual(['stale.cache', 'stale.cache']);
    expect(storedCache('stale')).toBeDefined();
  });

  it('should start cold on a cache it cannot parse', async () => {
    sessionStorage.setItem('corrupt.cache', '{');
    setItem.mockClear();

    await expect(init('corrupt')).resolves.toBeDefined();

    expect(fetches).toBe(Object.keys(mockManifest()).length);
    expect(storedCache('corrupt')).toBeDefined();
  });

  // 4.x stored shared chunks under their own key; v5 keeps them on their owners and leaves that key alone, an
  // orphan the page neither purges nor touches (docs/config.md, storage keys).
  it('should never read, write or remove a pre-seeded `shared-chunks` value', async () => {
    const orphan = JSON.stringify({ 'team/mfe1': { 'browser-shared': ['chunk-A.js'] } });
    sessionStorage.setItem('orphan.shared-chunks', orphan);
    setItem.mockClear();
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');

    await init('orphan');

    const touched = [...getItem.mock.calls, ...setItem.mock.calls, ...removeItem.mock.calls].map(
      ([key]) => key
    );
    expect(touched).toContain('orphan.cache');
    expect(touched).not.toContain('orphan.shared-chunks');
    expect(sessionStorage.getItem('orphan.shared-chunks')).toBe(orphan);
  });

  it('should not write to storage on a warm init', async () => {
    await init('warm');

    expect(setItem).toHaveBeenCalled();
    const afterCold = storageSnapshot();

    setItem.mockClear();
    fetches = 0;

    await init('warm');

    expect(fetches).toBe(0);
    expect(setItem).not.toHaveBeenCalled();
    expect(storageSnapshot()).toEqual(afterCold);
  });

  // The warm match rebuilds a stored remote's URL as `<scope>remoteEntry.json`, so an entry with another file name,
  // or listed with a query, never matches and is fetched again on every warm page. These rows pin today's behaviour.
  it.each([
    ['remoteEntry.json', 0],
    ['entry.json', 1],
    ['remoteEntry.json?v=1', 1],
  ])('should fetch a remote listed as %s %i time(s) on a warm init', async (file, warmFetches) => {
    globalThis.fetch = vi.fn(async () => {
      fetches++;
      return { ok: true, json: async () => mockRemoteEntry_MFE1() } as Response;
    });
    const initListing = () =>
      initFederation(
        { 'team/mfe1': mockScopeUrl_MFE1({ file }) },
        {
          storage: sessionStorageEntry,
          storageNamespace: `listed-as-${file}`,
          setImportMapFn: async importMap => importMap,
          loadModuleFn: async () => ({}),
        }
      );
    await initListing();
    expect(fetches).toBe(1);
    fetches = 0;

    await initListing();

    expect(fetches).toBe(warmFetches);
  });

  it('should write to storage again once a new remote is added', async () => {
    await init('added');
    setItem.mockClear();
    fetches = 0;

    await initFederation(
      { ...mockManifest(), 'team/host': mockRemoteEntry_HOST().url },
      {
        storage: sessionStorageEntry,
        storageNamespace: 'added',
        setImportMapFn: async importMap => importMap,
        loadModuleFn: async () => ({}),
      }
    );

    expect(fetches).toBe(1);
    expect(writtenKeys()).toEqual(['added.cache']);
  });

  it('should reproduce the cold result when every cached remote is overridden', async () => {
    let importMap: unknown;
    const initWith = (profile?: { overrideCachedRemotesIfURLMatches: boolean }) =>
      initFederation(mockManifest(), {
        storage: sessionStorageEntry,
        storageNamespace: 'overridden',
        setImportMapFn: async map => {
          importMap = map;
          return map;
        },
        loadModuleFn: async () => ({}),
        ...(profile ? { profile } : {}),
      });

    await initWith();
    const afterCold = { storage: storageSnapshot(), importMap };
    fetches = 0;

    await initWith({ overrideCachedRemotesIfURLMatches: true });

    expect(fetches).toBe(2);
    expect(importMap).toEqual(afterCold.importMap);
    expect(storageSnapshot()).toEqual(afterCold.storage);
  });
});
