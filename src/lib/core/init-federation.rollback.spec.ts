import { initFederation } from './init-federation';
import { localStorageEntry } from './4.config/storage';
import type { FetchedRemoteEntry, RemoteInfo } from './1.domain';
import type { ImportMap } from './1.domain/import-map/import-map.contract';
import { mockManifest } from 'lib/testing/domain/manifest.mock';
import {
  mockRemoteEntry_MFE1,
  mockRemoteEntry_MFE2,
  mockRemoteEntry_MFE3,
} from 'lib/testing/domain/remote-entry/remote-entry.mock';
import { mockExposedModuleA } from 'lib/testing/domain/remote-entry/exposes-info.mock';
import { mockSharedInfo, mockSharedInfoA } from 'lib/testing/domain/remote-entry/shared-info.mock';
import { cacheDocument, onWebStorage, readStored } from 'lib/testing/stored-state';

// The page's import map can't change, so a refused load must not swap the state behind it for what another tab
// committed to the same localStorage.
describe('initFederation: a refused runtime load while another tab commits', () => {
  const NS = 'two-tabs';
  const exposes = [mockExposedModuleA()];
  const mfe1 = mockRemoteEntry_MFE1({ exposes, shared: [mockSharedInfoA.v2_1_3()] });
  const mfe2 = mockRemoteEntry_MFE2({ exposes, shared: [] });
  const mfe3 = mockRemoteEntry_MFE3({ exposes, shared: [] });
  const refused = {
    ...mockRemoteEntry_MFE3({
      name: 'team/refused',
      exposes,
      shared: [
        mockSharedInfo('dep-a', { singleton: true, requiredVersion: '~9.0.0', version: '9.0.0' }),
      ],
    }),
    url: 'http://refused/remoteEntry.json',
  };
  const entries: FetchedRemoteEntry[] = [mfe1, mfe2, mfe3, refused];
  const storage = () => onWebStorage(localStorage, NS);
  const stored = () => readStored(storage());

  let maps: ImportMap[];
  const loaded = vi.fn(async (_url: string) => ({}));
  const openPage = () =>
    initFederation(mockManifest(), {
      storage: localStorageEntry,
      storageNamespace: NS,
      logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
      strict: { strictExternalCompatibility: true, strictRemoteEntry: true },
      setImportMapFn: async map => {
        maps.push(map);
        return map;
      },
      loadModuleFn: loaded,
    });

  const otherTab = () => {
    const elsewhere: RemoteInfo = {
      ...stored().remotes!['team/mfe1']!,
      scopeUrl: 'http://elsewhere/',
    };
    storage().set(
      'cache',
      cacheDocument({ remotes: { 'team/mfe1': elsewhere, 'team/other': elsewhere } })
    );
  };

  beforeEach(() => {
    localStorage.clear();
    maps = [];
    loaded.mockClear();
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const entry = entries.find(e => e.url === String(url));
      if (!entry) throw new Error(`No remoteEntry fixture for ${url}`);
      return { ok: true, json: async () => structuredClone(entry) } as Response;
    });
  });

  it.each(['cold', 'warm'])('keeps the state of a %s page', async kind => {
    if (kind === 'warm') await openPage();
    const page = await openPage();
    const before = structuredClone(page.adapters.remoteInfoRepo.getAll());
    const externals = structuredClone(page.adapters.sharedExternalsRepo.getFromScope());
    otherTab();
    const committedMaps = maps.length;

    await expect(page.initRemoteEntry(refused.url, 'team/refused')).rejects.toThrow(
      "Could not process remote 'team/refused'"
    );

    expect(maps).toHaveLength(committedMaps);
    expect(page.adapters.remoteInfoRepo.getAll()).toEqual(before);
    expect(page.adapters.sharedExternalsRepo.getFromScope()).toEqual(externals);
    await page.loadRemoteModule('team/mfe1', './wc-comp-a');
    await page.loadRemoteModule('team/mfe2', './wc-comp-a');
    expect(loaded.mock.calls.map(([url]) => url)).toEqual([
      expect.stringContaining(before['team/mfe1']!.scopeUrl),
      expect.stringContaining(before['team/mfe2']!.scopeUrl),
    ]);

    await page.initRemoteEntry(mfe3.url, 'team/mfe3');

    expect(Object.keys(stored().remotes!)).toEqual(['team/mfe1', 'team/mfe2', 'team/mfe3']);
    expect(stored().remotes!['team/mfe1']).toEqual(before['team/mfe1']);
  });
});
