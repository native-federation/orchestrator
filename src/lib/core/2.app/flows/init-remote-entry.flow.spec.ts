import { createInitRemoteEntryFlow } from './init-remote-entry.flow';
import { createInitDrivers } from 'lib/core/5.di/init.factory';
import { createFederationResult } from 'lib/core/5.di/federation-result.factory';
import { createCacheStore } from 'lib/core/3.adapters/storage/cache.store';
import { createVersionCheck } from 'lib/core/3.adapters/checks/version.check';
import { createStorageHandlerMock } from 'lib/testing/handlers/storage.mock';
import { cacheDocument, readStored } from 'lib/testing/stored-state';
import { mockAdapters } from 'lib/testing/adapters.mock';
import { mockConfig } from 'lib/testing/config.mock';
import { Optional } from 'lib/utils/optional';
import { NFError } from 'lib/core/native-federation.error';
import type { ConfigContract } from '../config/config.contract';
import type { DrivingContract } from '../driving-ports/driving.contract';
import type { InitDriversContract } from '../driver-ports/init/drivers.contract';
import type { InitRemoteEntryFlow } from '../driver-ports/init/flow.contract';
import { GLOBAL_SCOPE, type DenseSharedInfo, type RemoteEntry } from 'lib/core/1.domain';
import type { LoadRemoteModule } from 'lib/core/init-federation.contract';

// A dynamic load that fails must leave the page as if it never ran, against the real repositories: they
// live for the whole page, so a half-written failure is what the next load commits, and a remote info
// written before the failure makes a retry by name skip the fetch. Most cases run the exported flow bare, with
// no createFederationResult around it: the flow rolls back through its own rollbackChanges step.

const shared = (
  packageName: string,
  version: string | undefined,
  requiredVersion: string,
  o: Partial<DenseSharedInfo> = {}
): DenseSharedInfo =>
  ({
    packageName,
    version,
    requiredVersion,
    singleton: true,
    strictVersion: true,
    entries: { [packageName]: `${packageName}-${version}.js` },
    ...o,
  }) as DenseSharedInfo;

const entry = (name: string, deps: DenseSharedInfo[], o: Partial<RemoteEntry> = {}): RemoteEntry =>
  ({
    name,
    url: `http://${name}/remoteEntry.json`,
    remoteEntryUrl: `http://${name}/remoteEntry.json`,
    exposes: [{ key: './Cmp', outFileName: 'cmp.js' }],
    shared: deps,
    ...o,
  }) as unknown as RemoteEntry;

// The real repositories over one mock storage, so a spec can read what a load committed.
const realRepositories = (storageRef: Record<string, unknown>) => {
  const storage = { storage: createStorageHandlerMock(storageRef), clearStorage: false };
  return createCacheStore(storage);
};

// Bare chunks, so a refused load has chunk rows to leave behind.
const withChunks = (chunk: string): Partial<RemoteEntry> => ({
  exposes: [
    {
      key: './Cmp',
      outFileName: 'cmp.js',
      eagerChunks: [`${chunk}.js`],
    },
  ],
  chunkImports: { [`@flow-chunk/${chunk}`]: `${chunk}.js` },
});

// r1 accepts the shared 'a' but refuses 'b': '^2.0.0' with strictVersion cannot take the shared 1.0.0.
const refused = () =>
  entry(
    'r1',
    [shared('a', '1.0.0', '^1.0.0'), shared('b', '2.0.0', '^2.0.0')],
    withChunks('chunk-r1')
  );
const corrected = () =>
  entry(
    'r1',
    [shared('a', '1.0.0', '^1.0.0'), shared('b', '1.0.0', '^1.0.0')],
    withChunks('chunk-r1')
  );

// Every refusal sits on the last external, after one that joins a shared version, one that adds a new
// external and a scoped one, so each kind of write has had its chance to land.
const refusedOn = (last: DenseSharedInfo) => () =>
  entry(
    'r1',
    [
      shared('a', '1.0.0', '^1.0.0'),
      shared('d', '1.0.0', '^1.0.0'),
      shared('e', '1.0.0', '^1.0.0', { singleton: false }),
      last,
    ],
    withChunks('chunk-r1')
  );

describe('init-remote-entry flow: a failed load', () => {
  let storageRef: Record<string, unknown>;
  let config: ConfigContract;
  let adapters: DrivingContract;
  let drivers: InitDriversContract;
  let initRemoteEntry: InitRemoteEntryFlow;
  let served: Record<string, () => RemoteEntry>;

  afterEach(() => vi.restoreAllMocks());

  beforeEach(async () => {
    storageRef = {};

    config = mockConfig();
    config.strict.strictExternalCompatibility = true;
    config.profile.overrideCachedRemotes = 'init-only';

    adapters = {
      ...mockAdapters(),
      ...realRepositories(storageRef),
      versionCheck: createVersionCheck(),
    };
    served = {};
    adapters.remoteEntryProvider.provide = vi.fn((url: string) => Promise.resolve(served[url]!()));

    drivers = createInitDrivers({ config, adapters });
    initRemoteEntry = createInitRemoteEntryFlow({ flow: drivers, adapters, config });

    // What init.flow runs, from the fetched entries on.
    await drivers
      .processRemoteEntries([
        entry(
          'r0',
          [
            shared('a', '1.0.0', '^1.0.0'),
            shared('b', '1.0.0', '^1.0.0'),
            shared('c', '1.0.0', '^1.0.0'),
          ],
          withChunks('chunk-r0')
        ),
      ])
      .then(drivers.poolSharedExternals)
      .then(drivers.determineSharedExternals)
      .then(drivers.generateImportMap)
      .then(importMap => drivers.commitChanges(importMap, { override: true }));
  });

  const snapshot = () =>
    structuredClone({
      shared: adapters.sharedExternalsRepo.getFromScope(undefined),
      remotes: adapters.remoteInfoRepo.getAll(),
      scoped: adapters.scopedExternalsRepo.getAll(),
    });
  const stored = () => structuredClone(storageRef);

  it.each([
    {
      name: 'an incompatible version (strictExternalCompatibility)',
      flag: 'strictExternalCompatibility',
      last: shared('b', '2.0.0', '^2.0.0'),
    },
    {
      name: 'a mismatched range on the same version (strictExternalSameVersionCompatibility)',
      flag: 'strictExternalSameVersionCompatibility',
      last: shared('b', '1.0.0', '~1.0.0'),
    },
    {
      name: 'an invalid version (strictExternalVersion)',
      flag: 'strictExternalVersion',
      last: shared('b', undefined, '^1.0.0'),
    },
  ] as const)('leaves every repository untouched when refusing $name', async ({ flag, last }) => {
    config.strict[flag] = true;
    const before = snapshot();
    served['http://r1/remoteEntry.json'] = refusedOn(last);

    await expect(initRemoteEntry('http://r1/remoteEntry.json', 'r1')).rejects.toThrow(
      "Could not process remote 'r1'"
    );

    expect(snapshot()).toEqual(before);
  });

  it('lets a following successful load commit nothing of the refused remote', async () => {
    served['http://r1/remoteEntry.json'] = refused;
    served['http://r2/remoteEntry.json'] = () =>
      entry('r2', [shared('a', '1.0.0', '^1.0.0'), shared('b', '1.0.0', '^1.0.0')]);

    await expect(initRemoteEntry('http://r1/remoteEntry.json', 'r1')).rejects.toThrow();
    await initRemoteEntry('http://r2/remoteEntry.json', 'r2');

    const committed = JSON.stringify(storageRef);
    expect(committed).toContain('"r2"');
    expect(committed).not.toContain('r1');
    expect(
      adapters.sharedExternalsRepo
        .tryGet('a')
        .get()!
        .versions.flatMap(v => v.remotes.map(r => r.name))
    ).toEqual(['r0', 'r2']);
  });

  it('fetches and loads the remote again when it is retried by name', async () => {
    served['http://r1/remoteEntry.json'] = refused;
    await expect(initRemoteEntry('http://r1/remoteEntry.json', 'r1')).rejects.toThrow();

    served['http://r1/remoteEntry.json'] = corrected;
    await initRemoteEntry('http://r1/remoteEntry.json', 'r1');

    expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledTimes(2);
    expect(adapters.remoteInfoRepo.tryGetModule('r1', './Cmp').get()).toBe('http://r1/cmp.js');
    expect(
      adapters.sharedExternalsRepo
        .tryGet('b')
        .get()!
        .versions.flatMap(v => v.remotes.map(r => r.name))
    ).toEqual(['r0', 'r1']);
  });

  // update-cache has written every external and the remote info by the time the import map is built. No
  // remote entry reaches the converter's own strictImportMap throw today, so the converter is made to throw.
  it('leaves the repositories untouched when building the import map throws after update-cache wrote', async () => {
    config.strict.strictImportMap = true;
    vi.mocked(adapters.browser.setImportMapFn).mockClear();
    const before = snapshot();
    const persisted = stored();
    initRemoteEntry = createInitRemoteEntryFlow({
      flow: {
        ...drivers,
        convertToImportMap: () => Promise.reject(new NFError('Could not create ImportMap.')),
      },
      adapters,
      config,
    });
    served['http://r1/remoteEntry.json'] = corrected;

    await expect(initRemoteEntry('http://r1/remoteEntry.json', 'r1')).rejects.toThrow(
      'Could not create ImportMap.'
    );

    expect(snapshot()).toEqual(before);
    expect(stored()).toEqual(persisted);
    expect(adapters.browser.setImportMapFn).not.toHaveBeenCalled();
  });

  // Not a failed load, but the same promise: the page is left as it was. The committed map keeps serving r0's
  // previous build, so even under 'always' a reload of r0 from another URL replaces nothing, by name or without.
  it.each([
    { ref: 'r0', label: 'by name' },
    { ref: undefined, label: 'without a name' },
  ])(
    'leaves the page untouched when a remote that is already initialized is reloaded $label',
    async ({ ref }) => {
      config.profile.overrideCachedRemotes = 'always';
      vi.mocked(adapters.browser.setImportMapFn).mockClear();
      const before = snapshot();
      const persisted = stored();
      served['http://r0-v2/remoteEntry.json'] = () =>
        entry('r0', [shared('a', '1.0.0', '^1.0.0'), shared('b', '2.0.0', '^2.0.0')], {
          url: 'http://r0-v2/remoteEntry.json',
        });

      await expect(initRemoteEntry('http://r0-v2/remoteEntry.json', ref)).resolves.toBeUndefined();

      expect(snapshot()).toEqual(before);
      expect(stored()).toEqual(persisted);
      expect(adapters.browser.setImportMapFn).not.toHaveBeenCalled();
      expect(config.log.warn).toHaveBeenCalledWith(
        7,
        "[r0] Already initialized from 'http://r0/remoteEntry.json', ignoring 'http://r0-v2/remoteEntry.json'."
      );
    }
  );

  it('neither fetches nor warns when a remote is reloaded without a name from the URL it was initialized from', async () => {
    vi.mocked(adapters.browser.setImportMapFn).mockClear();
    const before = snapshot();

    await expect(initRemoteEntry('http://r0/remoteEntry.json')).resolves.toBeUndefined();

    expect(adapters.remoteEntryProvider.provide).not.toHaveBeenCalled();
    expect(config.log.warn).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(before);
    expect(adapters.browser.setImportMapFn).not.toHaveBeenCalled();
  });

  const dumps = () =>
    vi.mocked(config.log.debug).mock.calls.filter(([, msg]) => String(msg).includes('STATE DUMP'));

  // The wiring initFederation uses. The dump runs before the rollback, so it shows what the load wrote.
  it.each([
    { strictRemoteEntry: true, outcome: 'rejects' },
    { strictRemoteEntry: false, outcome: 'resolves' },
  ] as const)(
    'dumps the state the load left once, then rolls it back for the next load ($outcome under strictRemoteEntry: $strictRemoteEntry)',
    async ({ strictRemoteEntry }) => {
      config.strict.strictRemoteEntry = strictRemoteEntry;
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const result = createFederationResult({
        config,
        adapters,
        loadRemoteModule: vi.fn() as unknown as LoadRemoteModule,
        initRemoteEntryFlow: initRemoteEntry,
      });
      const before = snapshot();
      served['http://r1/remoteEntry.json'] = refused;
      served['http://r2/remoteEntry.json'] = () => entry('r2', [shared('a', '1.0.0', '^1.0.0')]);

      const loading = result.initRemoteEntry('http://r1/remoteEntry.json', 'r1');
      if (strictRemoteEntry) await expect(loading).rejects.toThrow("Could not process remote 'r1'");
      else await expect(loading).resolves.toBe(result);

      expect(dumps()).toHaveLength(1);
      expect(dumps()[0]![1]).toBe('[dynamic-init][r1] STATE DUMP');
      expect((dumps()[0]![2] as { remotes: Record<string, unknown> }).remotes['r1']).toBeDefined();
      expect(snapshot()).toEqual(before);

      await result.initRemoteEntry('http://r2/remoteEntry.json', 'r2');

      const committed = JSON.stringify(storageRef);
      expect(committed).toContain('"r2"');
      expect(committed).not.toContain('r1');
    }
  );

  it('rolls back even when the logger throws on the state dump', async () => {
    vi.mocked(config.log.debug).mockImplementation((_step, msg) => {
      if (String(msg).includes('STATE DUMP')) throw new Error('logger failed');
    });
    const before = snapshot();
    served['http://r1/remoteEntry.json'] = refused;

    // The logger's error replaces the load's: the rollback still ran, but the dump failed loudly.
    await expect(initRemoteEntry('http://r1/remoteEntry.json', 'r1')).rejects.toThrow(
      'logger failed'
    );

    expect(snapshot()).toEqual(before);
  });

  const failingFetch = () => {
    throw new NFError('404 - Not Found');
  };

  it('neither rolls back nor dumps when the fetch fails: nothing was written yet', async () => {
    const rollback = vi.spyOn(adapters.cache, 'rollback');
    const before = snapshot();
    served['http://r1/remoteEntry.json'] = failingFetch;

    await expect(initRemoteEntry('http://r1/remoteEntry.json', 'r1')).rejects.toThrow(
      '[r1] Could not fetch remoteEntry.'
    );

    expect(rollback).not.toHaveBeenCalled();
    expect(dumps()).toEqual([]);
    expect(snapshot()).toEqual(before);
  });

  // The provider answers both at the same moment, so the failure lands between r2's writes and its commit.
  it.each([
    ['r2', 'bad'],
    ['bad', 'r2'],
  ])('keeps a load that runs while another one fails to fetch (%s, %s)', async (...names) => {
    served['http://bad/remoteEntry.json'] = failingFetch;
    served['http://r2/remoteEntry.json'] = () => entry('r2', [shared('a', '1.0.0', '^1.0.0')]);

    const results = await Promise.allSettled(
      names.map(name => initRemoteEntry(`http://${name}/remoteEntry.json`, name))
    );

    expect(results.map(r => r.status)).toEqual(
      names.map(name => (name === 'bad' ? 'rejected' : 'fulfilled'))
    );
    expect(adapters.remoteInfoRepo.tryGetModule('r2', './Cmp').get()).toBe('http://r2/cmp.js');
    const { remotes } = readStored({ get: key => storageRef[key] });
    expect(Object.keys(remotes!)).toEqual(['r0', 'r2']);
  });

  it('commits a successful load with one write and without reading the storage', async () => {
    const storage = createStorageHandlerMock(storageRef);
    Object.assign(adapters, createCacheStore({ storage, clearStorage: false }));
    const cacheEntry = storage.mock.results[0]!.value;
    cacheEntry.get.mockClear();
    served['http://r1/remoteEntry.json'] = corrected;

    await initRemoteEntry('http://r1/remoteEntry.json', 'r1');

    expect(cacheEntry.get).not.toHaveBeenCalled();
    expect(cacheEntry.set).toHaveBeenCalledTimes(1);
  });

  // The app may clear its storage while the page is open, or something else may overwrite the document. The map
  // is committed, so the page still needs every remote it has.
  describe.each([
    ['is cleared', undefined],
    ['holds null', null],
    ['holds an empty document', cacheDocument()],
    ['holds a document of another version', cacheDocument({ version: '0.0.1' })],
    ['holds something else', 'not a cache'],
  ])('when the storage %s while the page is open', (_, value) => {
    beforeEach(() => {
      if (value === undefined) delete storageRef['cache'];
      else storageRef['cache'] = value;
    });

    it('keeps the live remotes when a fetch fails', async () => {
      const before = snapshot();
      served['http://r1/remoteEntry.json'] = failingFetch;

      await expect(initRemoteEntry('http://r1/remoteEntry.json', 'r1')).rejects.toThrow();

      expect(snapshot()).toEqual(before);
    });

    // The last external is refused only while it is stored, so the ones before it are already written.
    it('keeps the live remotes, and only those, when processing fails', async () => {
      config.strict.strictExternalSameVersionCompatibility = true;
      const before = snapshot();
      served['http://r1/remoteEntry.json'] = refusedOn(shared('b', '1.0.0', '~1.0.0'));

      await expect(initRemoteEntry('http://r1/remoteEntry.json', 'r1')).rejects.toThrow();

      const after = snapshot();
      expect(after.remotes).toEqual(before.remotes);
      expect(after.scoped).toEqual(before.scoped);
      // 'a' lost the copy r1 had added, so the next init elects it again.
      expect(after.shared).toEqual({ ...before.shared, a: { ...before.shared['a'], dirty: true } });

      served['http://r2/remoteEntry.json'] = () => entry('r2', [shared('a', '1.0.0', '^1.0.0')]);
      await initRemoteEntry('http://r2/remoteEntry.json', 'r2');

      const { remotes } = readStored({ get: key => storageRef[key] });
      expect(Object.keys(remotes!)).toEqual(['r0', 'r2']);
      expect(JSON.stringify(storageRef)).not.toContain('r1');
    });
  });

  it('dumps nothing when the load succeeds', async () => {
    served['http://r1/remoteEntry.json'] = corrected;

    await initRemoteEntry('http://r1/remoteEntry.json', 'r1');

    expect(dumps()).toEqual([]);
    expect(adapters.remoteInfoRepo.contains('r1')).toBe(true);
  });
});

// A runtime load decides no serving build, so it leaves the scopes it wrote for the next init to decide. The page
// runs under strictExternalCompatibility, where pooling marks nothing dirty: the marks must not depend on that.
describe('init-remote-entry flow: the scopes left to decide', () => {
  let storageRef: Record<string, unknown>;
  let adapters: DrivingContract;
  let initRemoteEntry: InitRemoteEntryFlow;
  let served: Record<string, () => RemoteEntry>;

  beforeEach(async () => {
    storageRef = {};
    const config = mockConfig();
    config.strict.strictExternalCompatibility = true;
    adapters = {
      ...mockAdapters(),
      ...realRepositories(storageRef),
      versionCheck: createVersionCheck(),
    };
    served = {};
    adapters.remoteEntryProvider.provide = vi.fn((url: string) => Promise.resolve(served[url]!()));
    const drivers = createInitDrivers({ config, adapters });
    initRemoteEntry = createInitRemoteEntryFlow({ flow: drivers, adapters, config });

    await drivers
      .processRemoteEntries([
        entry('r0', [
          shared('a', '1.0.0', '^1.0.0'),
          shared('t', '1.0.0', '^1.0.0', { shareScope: 'team' }),
          shared('o', '1.0.0', '^1.0.0', { shareScope: 'other' }),
        ]),
      ])
      .then(drivers.poolSharedExternals)
      .then(drivers.determineSharedExternals)
      .then(drivers.decideServingBuilds)
      .then(drivers.generateImportMap)
      .then(importMap => drivers.commitChanges(importMap, { override: true }));
  });

  it('starts from an init that leaves nothing to decide', () => {
    expect(readStored({ get: key => storageRef[key] }).undecidedScopes).toEqual([]);
  });

  it('marks exactly the share scopes the load wrote', async () => {
    served['http://r1/remoteEntry.json'] = () =>
      entry('r1', [
        shared('a', '1.0.0', '^1.0.0'),
        shared('t', '1.0.0', '^1.0.0', { shareScope: 'team' }),
      ]);

    await initRemoteEntry('http://r1/remoteEntry.json', 'r1');

    expect(readStored({ get: key => storageRef[key] }).undecidedScopes).toEqual([
      GLOBAL_SCOPE,
      'team',
    ]);
  });

  it('marks nothing for a load it rolls back', async () => {
    served['http://r1/remoteEntry.json'] = () =>
      entry('r1', [
        shared('t', '1.0.0', '^1.0.0', { shareScope: 'team' }),
        shared('a', '2.0.0', '^2.0.0'),
      ]);

    await expect(initRemoteEntry('http://r1/remoteEntry.json', 'r1')).rejects.toThrow(
      "Could not process remote 'r1'"
    );

    expect(readStored({ get: key => storageRef[key] }).undecidedScopes).toEqual([]);
    expect(adapters.sharedExternalsRepo.isUndecided('team')).toBe(false);
  });
});

// Nothing waits between get-remote-entry's "is it stored" check and update-cache's write, so a second load of a
// remote whose first load is still fetching finds it stored once its own fetch returns. Any real wait added between
// the two (a timer, I/O) would let both loads write it.
describe('init-remote-entry flow: overlapping loads', () => {
  let storageRef: Record<string, unknown>;
  let adapters: DrivingContract;
  let initRemoteEntry: InitRemoteEntryFlow;

  beforeEach(() => {
    storageRef = {};
    const config = mockConfig();
    adapters = {
      ...mockAdapters(),
      ...realRepositories(storageRef),
      versionCheck: createVersionCheck(),
    };
    const drivers = createInitDrivers({ config, adapters });
    initRemoteEntry = createInitRemoteEntryFlow({ flow: drivers, adapters, config });
  });

  it('stores a remote once when it is loaded again while its first load is still fetching', async () => {
    const served: Record<string, () => RemoteEntry> = {
      'http://a/remoteEntry.json': () =>
        entry('a', [
          shared('x', '1.0.0', '^1.0.0'),
          shared('z', '1.0.0', '^1.0.0'),
          shared('y', '1.0.0', '^1.0.0', { singleton: false }),
        ]),
      'http://b/remoteEntry.json': () => entry('b', [shared('x', '1.0.0', '^1.0.0')]),
    };
    // In call order: the first `a` returns last, after `b` and after the second `a`.
    const delays = [5, 0, 1];
    adapters.remoteEntryProvider.provide = vi.fn(
      (url: string) =>
        new Promise<RemoteEntry>(resolve =>
          setTimeout(() => resolve(served[url]!()), delays.shift())
        )
    );

    await Promise.all([
      initRemoteEntry('http://a/remoteEntry.json', 'a'),
      initRemoteEntry('http://b/remoteEntry.json', 'b'),
      initRemoteEntry('http://a/remoteEntry.json', 'a'),
    ]);

    const { remotes, shared: externals, scoped } = readStored({ get: key => storageRef[key] });
    expect(Object.keys(remotes!).sort()).toEqual(['a', 'b']);
    const rowsOf = (remote: string) =>
      Object.values(externals!)
        .flatMap(scope => Object.values(scope))
        .flatMap(external => external.versions)
        .flatMap(version => version.remotes.filter(copy => copy.name === remote))
        .map(copy => Object.keys(copy.entries));
    expect(rowsOf('a').sort()).toEqual([['x'], ['z']]);
    expect(rowsOf('b')).toEqual([['x']]);
    expect(Object.keys(scoped!['a']!)).toEqual(['y']);
  });
});

// The flow's side of the contract with the step, with the step stubbed: what it is called with, and that the
// load's own error survives it.
describe('init-remote-entry flow: rollbackChanges', () => {
  const drivers = (updateCache: InitDriversContract['updateCache']) =>
    ({
      getRemoteEntry: vi.fn(() => Promise.resolve(Optional.of(entry('r1', [])))),
      updateCache,
      rollbackChanges: vi.fn(() => Promise.resolve()),
    }) as unknown as InitDriversContract;
  const factory = (flow: InitDriversContract) => ({
    flow,
    adapters: mockAdapters(),
    config: mockConfig() as unknown as ConfigContract,
  });

  it('rolls back once, labelled with the remote name, and rethrows the load error', async () => {
    const error = new NFError('processing failed');
    const flow = drivers(vi.fn(() => Promise.reject(error)));

    await expect(
      createInitRemoteEntryFlow(factory(flow))('http://r1/remoteEntry.json')
    ).rejects.toBe(error);

    expect(flow.rollbackChanges).toHaveBeenCalledTimes(1);
    expect(flow.rollbackChanges).toHaveBeenCalledWith('[dynamic-init][r1]');
  });
});
