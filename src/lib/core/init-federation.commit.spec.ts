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
import type { ImportMap } from 'lib/core/1.domain';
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

  // 4.x stored shared chunks under their own key; v5 keeps them on their owners. A page that finds no usable
  // cache empties that key once, so an old cache can't keep the quota full next to `cache`; a warm page leaves it.
  it('should empty a pre-seeded `shared-chunks` value once, on the page that finds no cache', async () => {
    const orphan = JSON.stringify({ 'team/mfe1': { 'browser-shared': ['chunk-A.js'] } });
    sessionStorage.setItem('orphan.shared-chunks', orphan);
    setItem.mockClear();

    await init('orphan');

    expect(sessionStorage.getItem('orphan.shared-chunks')).toBe('null');
    expect(setItem.mock.calls.filter(([key]) => key === 'orphan.shared-chunks')).toHaveLength(1);

    setItem.mockClear();
    await init('orphan');

    expect(setItem).not.toHaveBeenCalled();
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

  const initListing = (namespace: string, file: string, profile: { cacheTag?: string } = {}) =>
    initFederation(
      { 'team/mfe1': mockScopeUrl_MFE1({ file }) },
      {
        storage: sessionStorageEntry,
        storageNamespace: namespace,
        setImportMapFn: async importMap => importMap,
        loadModuleFn: async () => ({}),
        profile,
      }
    );
  const servingMfe1 = () => {
    globalThis.fetch = vi.fn(async () => {
      fetches++;
      return { ok: true, json: async () => mockRemoteEntry_MFE1() } as Response;
    });
  };

  // A stored remote's entry URL is compared as listed, so these rows use forms `<scope>remoteEntry.json` doesn't
  // rebuild, and a cacheTag, which the fetch adds but the stored URL leaves out.
  it.each([
    ['entry.json', 'entry.json', {}],
    ['remoteEntry.json?v=1', 'remoteEntry.json?v=1', {}],
    ['remoteEntry.json with a cacheTag', 'remoteEntry.json', { cacheTag: 'tag' }],
  ])(
    'should fetch nothing on a warm init for a remote listed as %s',
    async (label, file, profile) => {
      servingMfe1();
      await initListing(`listed-as-${label}`, file, profile);
      expect(fetches).toBe(1);
      fetches = 0;

      await initListing(`listed-as-${label}`, file, profile);

      expect(fetches).toBe(0);
    }
  );

  // An entry URL without a file name: a tag in it would be taken for a folder.
  it.each(['remoteEntry.json', ''])(
    'should commit the same import map with and without a cacheTag for an entry at "%s"',
    async file => {
      servingMfe1();
      const commit = async (cacheTag?: string) => {
        const setImportMapFn = vi.fn(async (importMap: ImportMap) => importMap);
        await initFederation(
          { 'team/mfe1': `${mockScopeUrl_MFE1()}${file}` },
          {
            storageNamespace: `tag-${file}-${cacheTag}`,
            setImportMapFn,
            loadModuleFn: async () => ({}),
            profile: { cacheTag },
          }
        );
        return setImportMapFn.mock.calls;
      };
      const untagged = await commit();

      const tagged = await commit('feature/a');

      expect(globalThis.fetch).toHaveBeenLastCalledWith(
        `${mockScopeUrl_MFE1()}${file}?cacheTag=feature%2Fa`,
        { signal: expect.any(AbortSignal) }
      );
      expect(JSON.stringify(tagged)).toContain(mockScopeUrl_MFE1());
      expect(tagged).toEqual(untagged);
    }
  );

  // The accepted regression: two spellings of one remote that differ after the last `/` never match each other,
  // so pages that alternate them refetch it on every page.
  it('should fetch a remote again on each page that lists it in another form than the last', async () => {
    servingMfe1();
    const perPage: number[] = [];

    for (const file of ['remoteEntry.json', 'remoteEntry.json?v=1', 'remoteEntry.json']) {
      fetches = 0;
      await initListing('alternating', file);
      perPage.push(fetches);
    }

    expect(perPage).toEqual([1, 1, 1]);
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
