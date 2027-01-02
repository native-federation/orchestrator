import { initFederation } from './init-federation';
import { localStorageEntry } from './4.config/storage';
import type { StorageOptions } from './2.app/config/storage.contract';
import type { ImportMap } from './1.domain/import-map/import-map.contract';
import { mockManifest } from 'lib/testing/domain/manifest.mock';
import {
  mockRemoteEntry_MFE1,
  mockRemoteEntry_MFE2,
  mockRemoteEntry_MFE3,
} from 'lib/testing/domain/remote-entry/remote-entry.mock';
import { mockExposedModuleA } from 'lib/testing/domain/remote-entry/exposes-info.mock';

const later = (name: string, fields = {}) => ({
  ...mockRemoteEntry_MFE3({ exposes: [mockExposedModuleA()] }),
  name,
  url: `http://later/${name}/remoteEntry.json`,
  ...fields,
});
const [remoteA, remoteB] = [later('team/a'), later('team/b')];
// Without `shared` an entry fails halfway its processing, which rolls the page back.
const broken = later('team/broken', { shared: undefined });

// Every init stands for a page in some tab: each reads localStorage for itself, and all of them share it.
describe('initFederation (localStorageEntry, several tabs)', () => {
  const NS = 'tabs';
  const listed = ['team/mfe1', 'team/mfe2'];
  let fetched: string[];

  const openPage = async (options: StorageOptions = {}, manifest = mockManifest()) => {
    const maps: ImportMap[] = [];
    const { initRemoteEntry, adapters } = await initFederation(manifest, {
      storage: localStorageEntry,
      storageNamespace: NS,
      setImportMapFn: async map => {
        maps.push(map);
        return map;
      },
      ...options,
    });
    return {
      load: (entry: { url: string; name: string }) => initRemoteEntry(entry.url, entry.name),
      remotes: () => Object.keys(adapters.remoteInfoRepo.getAll()),
      lastMap: () => maps.at(-1)!,
    };
  };

  beforeEach(() => {
    localStorage.clear();
    fetched = [];
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const entries = [mockRemoteEntry_MFE1(), mockRemoteEntry_MFE2(), remoteA, remoteB, broken];
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const entry = entries.find(e => e.url === String(url));
      if (!entry) throw new Error(`No remoteEntry fixture for ${url}`);
      fetched.push(entry.name);
      return { ok: true, json: async () => entry } as Response;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps its own remotes when a load fails after another tab saved', async () => {
    const [page1, page2] = [await openPage(), await openPage()];
    await page1.load(remoteA);
    await page2.load(remoteB);

    await expect(page1.load(broken)).rejects.toThrow();

    expect(page1.remotes()).toEqual([...listed, 'team/a']);
  });

  it("can still add the other tab's remote after a failed load", async () => {
    const [page1, page2] = [await openPage(), await openPage()];
    await page2.load(remoteB);
    await expect(page1.load(broken)).rejects.toThrow();
    fetched = [];

    await page1.load(remoteB);

    expect(fetched).toEqual(['team/b']);
    expect(Object.keys(page1.lastMap().imports)).toContain('team/b/./wc-comp-a');
    expect(page1.remotes()).toEqual([...listed, 'team/b']);
  });

  it('takes nothing over after a failed load when it opened without a cache', async () => {
    const [page1, page2] = [await openPage({}, {}), await openPage({}, {})];
    await page2.load(remoteB);

    await expect(page1.load(broken)).rejects.toThrow();

    expect(page1.remotes()).toEqual([]);
  });

  it('keeps its own remotes when a load fails after another tab cleared the storage', async () => {
    const page1 = await openPage();
    await page1.load(remoteA);
    await openPage({ clearStorage: true });

    await expect(page1.load(broken)).rejects.toThrow();

    expect(page1.remotes()).toEqual([...listed, 'team/a']);
  });

  it('starts the next page from the last save of any tab', async () => {
    const [page1, page2] = [await openPage(), await openPage()];
    await page1.load(remoteA);
    await page2.load(remoteB);
    fetched = [];

    const next = await openPage();

    expect(next.remotes()).toEqual([...listed, 'team/b']);
    expect(fetched).toEqual([]);
  });

  // Two inits on one page share the published getter, which belongs to the second.
  it("publishes the first init's save when a second init shares its namespace", async () => {
    const first = await openPage();
    await openPage();
    const get = globalThis.__NF_ORCHESTRATOR__!.storage[NS]!.get!;
    get('cache');

    await first.load(remoteA);

    expect(Object.keys((get('cache') as { remotes: object }).remotes)).toContain('team/a');
  });
});
