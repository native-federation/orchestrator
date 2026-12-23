import { createCacheStore, parseCache } from './cache.store';
import { createStorageHandlerMock } from 'lib/testing/handlers/storage.mock';
import { cacheDocument } from 'lib/testing/stored-state';
import {
  mockRemoteInfo,
  mockRemoteInfo_MFE1,
} from 'lib/testing/domain/remote-info/remote-info.mock';
import { mockExternal_A } from 'lib/testing/domain/externals/external.mock';
import { GLOBAL_SCOPE } from 'lib/core/1.domain';
import { ORCHESTRATOR_VERSION } from 'lib/core/2.app/config/orchestrator-version';
import type { StorageConfig, StorageEntryCreator } from 'lib/core/2.app/config/storage.contract';
import { createStorageConfig } from 'lib/core/4.config/storage/storage.config';
import { localStorageEntry } from 'lib/core/4.config/storage/local.storage';
import { createMockLogHandler } from 'lib/testing/handlers/log.handler';
import { globalThisStorageEntry } from 'lib/core/4.config/storage/global-this.storage';

describe('parseCache', () => {
  it.each([
    ['null', null],
    ['an array', [cacheDocument()]],
    ['a document without its shared section', { ...cacheDocument(), shared: undefined }],
    [
      'a document with undecidedScopes not an array',
      cacheDocument({ undecidedScopes: {} as never }),
    ],
    ['a document stamped by another version', cacheDocument({ version: '0.0.1' })],
  ])('rejects %s', (_, value) => {
    expect(parseCache(value)).toBeUndefined();
  });

  it('accepts a document this version stored', () => {
    const doc = cacheDocument({ remotes: { 'team/mfe1': mockRemoteInfo_MFE1() } });

    expect(parseCache(structuredClone(doc))).toEqual(doc);
  });
});

describe('createCacheStore', () => {
  const setup = (cache?: unknown) => {
    const storageRef: Record<string, unknown> = cache === undefined ? {} : { cache };
    const handler = createStorageHandlerMock(storageRef);
    const store = createCacheStore({ storage: handler, clearStorage: false });
    return { ...store, storageRef, entry: handler.mock.results[0]!.value };
  };

  it('writes nothing on a commit after a cold open that changed nothing', () => {
    const { cache, entry } = setup();

    cache.commit();

    expect(entry.set).not.toHaveBeenCalled();
  });

  it('writes every section in one document, once per commit', () => {
    const { cache, entry, storageRef, remoteInfoRepo, sharedExternalsRepo } = setup();
    remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo_MFE1());
    sharedExternalsRepo.addOrUpdate('dep-a', mockExternal_A());
    sharedExternalsRepo.markUndecided('team');

    cache.commit();
    cache.commit();

    expect(entry.set).toHaveBeenCalledTimes(1);
    expect(storageRef['cache']).toEqual(
      cacheDocument({
        undecidedScopes: ['team'],
        remotes: { 'team/mfe1': mockRemoteInfo_MFE1() },
        shared: { [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() } },
      })
    );
  });

  it('starts cold, and writes an empty document, over a cache it cannot read', () => {
    const storageRef: Record<string, unknown> = {};
    const unreadable = () => ({
      get: () => {
        throw new SyntaxError('Unexpected end of JSON input');
      },
      set: (value: unknown) => void (storageRef['cache'] = value),
      clear: vi.fn(),
    });

    const { remoteInfoRepo } = createCacheStore({
      storage: unreadable as never,
      clearStorage: false,
    });

    expect(remoteInfoRepo.getAll()).toEqual({});
    expect(storageRef['cache']).toEqual(cacheDocument());
  });
});

// Through the write guard, which remembers this page's last commit. localStorage because tabs share it; wrapped, it
// is a custom storage to the guard, which then only has the objects `get` and `set` exchange.
describe.each<[string, StorageEntryCreator]>([
  ['localStorage', localStorageEntry],
  [
    'a custom storage',
    namespace => (key, initialValue) => ({ ...localStorageEntry(namespace)(key, initialValue) }),
  ],
])('createCacheStore: rollback while another tab writes (%s)', (_, storage) => {
  const NS = 'rollback';
  const openPage = () => {
    const log = createMockLogHandler();
    const config = createStorageConfig({ storage, storageNamespace: NS }, log);
    return createCacheStore(config);
  };
  const seedText = (text: string) => localStorage.setItem(`${NS}.cache`, text);
  const seedMfe1 = () =>
    seedText(JSON.stringify(cacheDocument({ remotes: { 'team/mfe1': mockRemoteInfo_MFE1() } })));

  const otherTab: [string, string][] = [
    [
      'a document of this version',
      JSON.stringify(cacheDocument({ remotes: { 'team/other': mockRemoteInfo_MFE1() } })),
    ],
    [
      'a document of another version',
      JSON.stringify(cacheDocument({ version: '0.0.1', remotes: {} })),
    ],
    ['text it cannot read', '{'],
  ];

  beforeEach(() => localStorage.clear());

  it.each(otherTab)('returns to its last commit over %s', (_, text) => {
    seedMfe1();
    const { cache, remoteInfoRepo } = openPage();
    remoteInfoRepo.addOrUpdate('team/mfe2', mockRemoteInfo_MFE1());
    cache.commit();
    seedText(text);
    remoteInfoRepo.addOrUpdate('team/refused', mockRemoteInfo_MFE1());

    cache.rollback();

    expect(Object.keys(remoteInfoRepo.getAll())).toEqual(['team/mfe1', 'team/mfe2']);
  });

  it.each(otherTab)(
    'returns to what it opened with, having written nothing, over %s',
    (_, text) => {
      seedMfe1();
      const { cache, remoteInfoRepo } = openPage();
      seedText(text);
      remoteInfoRepo.addOrUpdate('team/refused', mockRemoteInfo_MFE1());

      cache.rollback();

      expect(remoteInfoRepo.getAll()).toEqual({ 'team/mfe1': mockRemoteInfo_MFE1() });
    }
  );

  it.each(otherTab)('returns to empty when it opened cold, over %s', (_, text) => {
    const { cache, remoteInfoRepo } = openPage();
    seedText(text);
    remoteInfoRepo.addOrUpdate('team/refused', mockRemoteInfo_MFE1());

    cache.rollback();

    expect(remoteInfoRepo.getAll()).toEqual({});
  });
});

const NAMESPACE = '__NF_VERSION_STAMP_SPEC__';
const raw = () => (globalThis as unknown as Record<string, Record<string, unknown>>)[NAMESPACE]!;
// The backend keeps JSON text.
const stored = (key: string) => {
  const value = raw()[key];
  return typeof value === 'string' ? JSON.parse(value) : value;
};
const seed = (key: string, value: unknown) => (raw()[key] = JSON.stringify(value));
// The globalThis backend, with every `set` it receives recorded.
const sets = vi.fn();
const create = (clearStorage = false): StorageConfig => {
  const backend = globalThisStorageEntry(NAMESPACE);
  return {
    storage: (key, initialValue) => {
      const entry = backend(key, initialValue);
      return { ...entry, set: value => (sets(value), entry.set(value)) };
    },
    clearStorage,
  };
};

// A cache without a stamp, and a pool verdict whose cause no longer exists.
const unstampedCache = () => ({
  undecidedScopes: [],
  scoped: {},
  remotes: { 'team/mfe1': { scopeUrl: 'http://mfe1/', exposes: [] } },
  shared: {
    __GLOBAL__: {
      '@angular/core': {
        dirty: false,
        versions: [
          {
            tag: '19.2.15',
            host: false,
            action: 'scope',
            remotes: [
              {
                name: 'team/mfe1',
                file: 'core.js',
                requiredVersion: '^19.0.0',
                strictVersion: false,
                cached: true,
                poolCause: 'torn',
              },
            ],
          },
        ],
      },
    },
  },
});

const seedCache = (fields: object = {}) => {
  (globalThis as unknown as Record<string, unknown>)[NAMESPACE] = {};
  seed('cache', { ...unstampedCache(), ...fields });
};

const coldInit = (config: StorageConfig) => {
  const { sharedExternalsRepo, remoteInfoRepo } = createCacheStore(config);
  expect(sharedExternalsRepo.getFromScope()).toEqual({});
  // The remotes go too, or a warm init would skip refetching them and never refill the externals.
  expect(remoteInfoRepo.tryGet('team/mfe1').isPresent()).toBe(false);
};

// vitest defines __NF_ORCHESTRATOR_VERSION__ from package.json, as build.js does, so this is a real release
// version here rather than the 'dev' an unbundled build reports.
describe('createCacheStore: orchestrator version stamp', () => {
  beforeEach(() => {
    delete (globalThis as unknown as Record<string, unknown>)[NAMESPACE];
    sets.mockClear();
  });

  const stampCurrent = (fields: object = {}) =>
    seedCache({ version: ORCHESTRATOR_VERSION, ...fields });

  const warmInit = (config: StorageConfig) => {
    expect(createCacheStore(config).remoteInfoRepo.tryGet('team/mfe1').isPresent()).toBe(true);
  };

  it('stamps what it commits with the running orchestrator version', () => {
    expect(ORCHESTRATOR_VERSION).toMatch(/^\d+\.\d+\.\d+/);
    const { remoteInfoRepo, cache } = createCacheStore(create());
    remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo('http://mfe1/'));
    cache.commit();

    expect(stored('cache').version).toBe(ORCHESTRATOR_VERSION);
  });

  it('keeps an empty storage as is until the first commit', () => {
    createCacheStore(create());

    expect(raw()).toEqual({});
  });

  it('keeps a cache the same version wrote: the next init is warm', () => {
    stampCurrent();
    warmInit(create());
  });

  it('keeps the undecided scopes the last page stored', () => {
    stampCurrent({ undecidedScopes: ['team'] });

    expect(createCacheStore(create()).sharedExternalsRepo.isUndecided('team')).toBe(true);
  });

  it('drops a cache without a stamp, and stores an empty stamped one', () => {
    seedCache();
    coldInit(create());
    expect(stored('cache')).toEqual(cacheDocument());
  });

  // Another release, an unbundled 'dev' build, or anything that is not a version string.
  it.each(['0.0.1', '99.0.0', 'dev', 1])('drops a cache stamped %s', other => {
    stampCurrent({ version: other, undecidedScopes: ['team'] });
    coldInit(create());
    expect(stored('cache')).toEqual(cacheDocument());
  });

  // A document this version would trust as it is would break every init until the storage is cleared.
  it.each<[string, unknown]>([
    ['a string', ORCHESTRATOR_VERSION],
    ['an array', [ORCHESTRATOR_VERSION]],
    ...(['remotes', 'scoped', 'shared'] as const).flatMap((section): [string, unknown][] => [
      [`a document without its ${section} section`, { ...cacheDocument(), [section]: undefined }],
      [
        `a document whose ${section} section is not an object`,
        { ...cacheDocument(), [section]: [] },
      ],
    ]),
    [
      'a document whose undecidedScopes is not an array',
      { ...cacheDocument(), undecidedScopes: {} },
    ],
  ])('drops a cache that is %s', (_, value) => {
    seedCache();
    seed('cache', value);
    coldInit(create());
    expect(stored('cache')).toEqual(cacheDocument());
  });

  // Left at full size next to `cache`, an old cache could keep the quota full and every page cold.
  const seedOldKeys = () => {
    const { remotes, shared } = unstampedCache();
    seed('remotes', remotes);
    seed('shared-externals', shared);
    seed('scoped-externals', {});
    seed('cache-state', { version: ORCHESTRATOR_VERSION, undecidedScopes: [] });
    raw()['shared-chunks'] = '{';
  };
  const OLD_KEYS = [
    'remotes',
    'shared-externals',
    'scoped-externals',
    'cache-state',
    'shared-chunks',
  ];

  it.each([
    ['no cache', () => {}],
    ['a stale cache', () => seedCache()],
  ])('empties the keys of orchestrator 4 on a page that finds %s', (_, seedTheCache) => {
    (globalThis as unknown as Record<string, unknown>)[NAMESPACE] = {};
    seedTheCache();
    seedOldKeys();

    coldInit(create());

    expect(OLD_KEYS.map(key => raw()[key])).toEqual(OLD_KEYS.map(() => 'null'));
  });

  it('leaves the keys of orchestrator 4 alone on a page with a usable cache', () => {
    seedCache({ version: ORCHESTRATOR_VERSION });
    seedOldKeys();
    const before = { ...raw() };

    createCacheStore(create());

    expect(raw()).toEqual(before);
  });

  it('creates no old keys that were not there', () => {
    (globalThis as unknown as Record<string, unknown>)[NAMESPACE] = {};

    coldInit(create());

    expect(raw()).toEqual({});
  });

  it('drops once: the next page opens the empty cache without writing', () => {
    seedCache();
    createCacheStore(create());
    expect(sets).toHaveBeenCalledTimes(1);

    createCacheStore(create());

    expect(sets).toHaveBeenCalledTimes(1);
    expect(stored('cache')).toEqual(cacheDocument());
  });

  it('still honours an explicit clearStorage', () => {
    stampCurrent({ undecidedScopes: ['team'] });
    coldInit(create(true));
    expect(stored('cache')).toEqual(cacheDocument());
  });
});
