import { createCacheStore } from './cache.store';
import {
  GLOBAL_SCOPE,
  SharedExternal,
  SharedExternals,
  shareScope,
  STRICT_SCOPE,
} from 'lib/core/1.domain/externals/external.contract';
import { createStorageHandlerMock } from 'lib/testing/handlers/storage.mock';
import { StorageConfig } from 'lib/core/2.app/config';
import { mockVersion } from 'lib/testing/domain/externals/version.mock';
import { Optional } from 'lib/utils/optional';
import { cacheDocument } from 'lib/testing/stored-state';
import { ForSharedExternalsStorage } from 'lib/core/2.app/driving-ports/for-shared-externals-storage.port';
import type { ForCacheStorage } from 'lib/core/2.app/driving-ports/for-cache-storage.port';
import {
  mockExternal,
  mockExternal_A,
  mockExternal_B,
} from 'lib/testing/domain/externals/external.mock';

const v2_1_1 = '2.1.1';
const v2_1_2 = '2.1.2';
const v2_2_1 = '2.2.1';

describe('createSharedExternalsRepository', () => {
  const setupWithCache = (data: Record<string, Record<string, SharedExternal>> = {}) => {
    const mockStorage: Record<string, any> = {
      cache: cacheDocument({ shared: data as SharedExternals }),
    };
    const mockStorageEntry = createStorageHandlerMock(mockStorage);
    const { sharedExternalsRepo: externalsRepo, cache } = createCacheStore({
      storage: mockStorageEntry,
      clearStorage: false,
    });
    const entry = mockStorageEntry.mock.results[0]!.value;
    const stored = () => mockStorage['cache'].shared;
    return { stored, externalsRepo, entry, cache };
  };

  describe('initialization', () => {
    it('should not write to storage before a mutation is committed', () => {
      const mockStorage: Record<string, unknown> = {};
      const mockStorageEntry = createStorageHandlerMock(mockStorage);

      const { sharedExternalsRepo: externalsRepo, cache } = createCacheStore({
        storage: mockStorageEntry,
        clearStorage: false,
      });
      cache.commit();

      expect(mockStorage['cache']).toBeUndefined();
      expect(externalsRepo.getScopes()).toEqual([GLOBAL_SCOPE]);
      expect(externalsRepo.getFromScope()).toEqual({});
    });

    it('should reset cache when in config', () => {
      const mockStorage = {
        cache: cacheDocument({ shared: { [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() } } }),
      };
      const mockStorageEntry = createStorageHandlerMock(mockStorage);

      const mockConfig: StorageConfig = {
        storage: mockStorageEntry,
        clearStorage: true,
      };
      createCacheStore(mockConfig);

      expect(mockStorage.cache).toEqual(cacheDocument());
    });
  });

  describe('getFromScope', () => {
    it('should return empty object if no shared deps', () => {
      const { externalsRepo } = setupWithCache({});

      const actual: shareScope = externalsRepo.getFromScope();

      expect(actual).toEqual({});
    });

    it('should return all shared deps of a particular scope', () => {
      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
        ['custom-scope']: { 'dep-b': mockExternal_B() },
      });

      const actual: shareScope = externalsRepo.getFromScope('custom-scope');

      expect(actual).toEqual({ 'dep-b': mockExternal_B() });
    });

    it('should return all shared deps of the global scope by default', () => {
      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
        ['custom-scope']: { 'dep-b': mockExternal_B() },
      });

      const actual: shareScope = externalsRepo.getFromScope();

      expect(actual).toEqual({ 'dep-a': mockExternal_A() });
    });
  });

  describe('scopeType', () => {
    it('should return "global" for global scope', () => {
      const { externalsRepo } = setupWithCache({});

      expect(externalsRepo.scopeType(GLOBAL_SCOPE)).toBe('global');
    });

    it('should return "global" for undefined scope', () => {
      const { externalsRepo } = setupWithCache({});

      expect(externalsRepo.scopeType(undefined)).toBe('global');
    });

    it('should return "strict" for strict scope', () => {
      const { externalsRepo } = setupWithCache({});

      expect(externalsRepo.scopeType(STRICT_SCOPE)).toBe('strict');
    });

    it('should return false for custom scopes', () => {
      const { externalsRepo } = setupWithCache({});

      expect(externalsRepo.scopeType('custom-scope')).toBe('shareScope');
    });
  });

  describe('tryGet', () => {
    let repository: ForSharedExternalsStorage;

    beforeEach(() => {
      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
        ['custom-scope']: { 'dep-b': mockExternal_B() },
      });
      repository = externalsRepo;
    });

    it('should return the versions', () => {
      const actual: Optional<SharedExternal> = repository.tryGet('dep-a');
      const expected: SharedExternal = mockExternal_A();

      expect(actual.isPresent()).toBe(true);
      expect(actual.get()).toEqual(expected);
    });

    it('should return empty optional if version doesnt exist', () => {
      const { externalsRepo } = setupWithCache({});

      const actual: Optional<SharedExternal> = externalsRepo.tryGet('dep-a');

      expect(actual.isPresent()).toBe(false);
      expect(actual.get()).toEqual(undefined);
    });

    it('should return an external from a custom scope', () => {
      const actual: Optional<SharedExternal> = repository.tryGet('dep-b', 'custom-scope');
      const expected: SharedExternal = mockExternal_B();

      expect(actual.isPresent()).toBe(true);
      expect(actual.get()).toEqual(expected);
    });

    it('should return empty optional if only other externals exist', () => {
      const actual: Optional<SharedExternal> = repository.tryGet('dep-b'); // from global scope
      const expected = undefined;

      expect(actual.isPresent()).toBe(false);
      expect(actual.get()).toEqual(expected);
    });

    it('should not return an external from a different scope', () => {
      const actual: Optional<SharedExternal> = repository.tryGet('dep-a', 'custom-scope');
      const expected = undefined;

      expect(actual.isPresent()).toBe(false);
      expect(actual.get()).toEqual(expected);
    });
  });

  describe('addOrUpdate', () => {
    let repository: ForSharedExternalsStorage;
    let cache: ForCacheStorage;
    let stored: () => unknown;

    beforeEach(() => {
      ({ externalsRepo: repository, stored, cache } = setupWithCache({}));
    });

    it('should not add or update storage if no commit', () => {
      repository.addOrUpdate('dep-a', mockExternal_A());
      expect(stored()).toEqual({});
    });

    it('should add a new external to global storage after commit', () => {
      repository.addOrUpdate('dep-a', mockExternal_A());
      expect(stored()).toEqual({});

      cache.commit();

      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
      });
    });

    it('should add a new external to custom shareScope storage after commit', () => {
      repository.addOrUpdate('dep-a', mockExternal_A(), 'custom-scope');
      expect(stored()).toEqual({});

      cache.commit();
      expect(stored()).toEqual({
        'custom-scope': { 'dep-a': mockExternal_A() },
      });
    });

    it('should replace versions for an existing external', () => {
      const { stored, externalsRepo, cache } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
      });

      externalsRepo.addOrUpdate('dep-a', {
        dirty: false,
        versions: [mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe1'] })],
      });

      cache.commit();

      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: {
          'dep-a': {
            dirty: false,
            versions: [mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe1'] })],
          },
        },
      });
    });

    it('should keep other externals when adding a new one', () => {
      const { stored, externalsRepo, cache } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
      });

      externalsRepo.addOrUpdate('dep-b', mockExternal_B());

      cache.commit();

      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: {
          'dep-a': mockExternal_A(),
          'dep-b': mockExternal_B(),
        },
      });
    });

    it('should keep other externals when updating an existing one', () => {
      const versionA = mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe1'] });
      const versionB = mockVersion.shared(v2_2_1, 'dep-b', { remotes: ['team/mfe1'] });

      const { stored, externalsRepo, cache } = setupWithCache({
        [GLOBAL_SCOPE]: {
          'dep-a': { dirty: false, versions: [versionA] },
          'dep-b': { dirty: false, versions: [versionB] },
        },
      });

      const newVersionA = mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['team/mfe1'] });

      externalsRepo.addOrUpdate('dep-a', { dirty: false, versions: [newVersionA] });
      cache.commit();

      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: {
          'dep-a': { dirty: false, versions: [newVersionA] },
          'dep-b': { dirty: false, versions: [versionB] },
        },
      });
    });

    it('should add multiple versions for the same external', () => {
      const versionA1 = mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe1'] });
      const versionA2 = mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['team/mfe1'] });

      const { stored, externalsRepo, cache } = setupWithCache({});

      externalsRepo.addOrUpdate('dep-a', { dirty: false, versions: [versionA1, versionA2] });
      cache.commit();

      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: {
          'dep-a': {
            dirty: false,
            versions: [versionA1, versionA2],
          },
        },
      });
    });

    it('should return the repository instance for chaining', () => {
      const result = repository.addOrUpdate('dep-a', mockExternal_A());
      expect(result).toBe(repository);
    });

    it('should handle complex scenarios', () => {
      const { stored, externalsRepo, cache } = setupWithCache({});

      externalsRepo
        .addOrUpdate(
          'dep-a',
          mockExternal.shared([
            mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe1', 'team/mfe2'] }),
            mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['team/mfe3'] }),
          ])
        )
        .addOrUpdate(
          'dep-b',
          mockExternal.shared([
            mockVersion.shared('4.17.21', 'dep-b', {
              remotes: {
                'team/mfe1': { cached: true },
                'team/mfe2': { strictVersion: false },
              },
            }),
          ])
        );
      cache.commit();

      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: {
          'dep-a': mockExternal.shared([
            mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe1', 'team/mfe2'] }),
            mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['team/mfe3'] }),
          ]),
          'dep-b': mockExternal.shared([
            mockVersion.shared('4.17.21', 'dep-b', {
              remotes: {
                'team/mfe1': { cached: true },
                'team/mfe2': { strictVersion: false },
              },
            }),
          ]),
        },
      });
    });
  });

  describe('getScopes', () => {
    let repository: ForSharedExternalsStorage;

    beforeEach(() => {
      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
        ['custom-scope']: { 'dep-b': mockExternal_B() },
      });
      repository = externalsRepo;
    });

    it('should return all scopes by default', () => {
      const actual = repository.getScopes();
      expect(actual).toEqual(['__GLOBAL__', 'custom-scope']);
    });

    it('should exclude the global scope when in options', () => {
      const actual = repository.getScopes({ includeGlobal: false });
      expect(actual).toEqual(['custom-scope']);
    });
  });

  describe('removeFromAllScopes', () => {
    it('should remove all external versions from the global scope', () => {
      const versionA1 = mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['team/mfe1'] });
      const versionA2 = mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe2'] });
      const versionD1 = mockVersion.shared(v2_1_2, 'dep-d', {
        remotes: ['team/mfe2', 'team/mfe3'],
      });

      const { externalsRepo, stored, cache } = setupWithCache({
        [GLOBAL_SCOPE]: {
          'dep-a': { dirty: false, versions: [versionA1, versionA2] },
          'dep-d': { dirty: false, versions: [versionD1] },
        },
      });

      externalsRepo.removeFromAllScopes(new Set(['team/mfe1']));
      cache.commit();

      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: {
          'dep-a': { dirty: true, versions: [versionA2] },
          'dep-d': { dirty: false, versions: [versionD1] },
        },
      });
    });

    // Rewritten: this used to assert that losing one copy of a version that keeps others leaves the
    // external clean, on the grounds that its tag list did not change. The tag list is not the whole
    // record — the removed copy may have been the version's basis, and under pooling it may be the build a
    // surviving copy's `servedBy` names. An override whose replacement entry no longer declares this
    // external never marks it dirty itself, so nothing would re-elect it and the record would keep pointing
    // at a build that no longer serves it. `dirty` is now set for any lost copy.
    it('should set the external dirty flag when a version loses one of its copies', () => {
      const versionB1 = mockVersion.shared(v2_1_2, 'dep-b', {
        remotes: ['team/mfe1', 'team/mfe2'],
      });
      const versionD1 = mockVersion.shared(v2_1_2, 'dep-d', {
        remotes: ['team/mfe2', 'team/mfe3'],
      });

      const { externalsRepo, stored, cache } = setupWithCache({
        [GLOBAL_SCOPE]: {
          'dep-b': { dirty: false, versions: [versionB1] },
          'dep-d': { dirty: false, versions: [versionD1] },
        },
      });

      externalsRepo.removeFromAllScopes(new Set(['team/mfe1']));
      cache.commit();

      const versionB1_withoutTeam1 = mockVersion.shared(v2_1_2, 'dep-b', {
        remotes: ['team/mfe2'],
      });
      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: {
          'dep-b': { dirty: true, versions: [versionB1_withoutTeam1] },
          'dep-d': { dirty: false, versions: [versionD1] },
        },
      });
    });

    // `determine` grants a version with `host: true` precedence over every other version of the external,
    // and pooling's `copiesByRemote` reads it to decide who pooling may never repoint. Both then take `remotes[0]` for
    // the host — so leaving the flag on a version the host just left hands both to whoever moved up, and a
    // host that moved to another tag loses to the tag it abandoned.
    it('should clear the host flag when the leading copy is evicted', () => {
      const version = mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['host', 'team/mfe1'] });

      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': { dirty: false, versions: [version] } },
      });

      externalsRepo.removeFromAllScopes(new Set(['host']));

      const external = externalsRepo.tryGet('dep-a').get()!;
      expect(external.versions[0]!.remotes.map(r => r.name)).toEqual(['team/mfe1']);
      expect(external.versions[0]!.host).toBe(false);
    });

    it('should keep the host flag when a trailing copy is evicted', () => {
      const version = mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['host', 'team/mfe1'] });

      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': { dirty: false, versions: [version] } },
      });

      externalsRepo.removeFromAllScopes(new Set(['team/mfe1']));

      expect(externalsRepo.tryGet('dep-a').get()!.versions[0]!.host).toBe(true);
    });

    it('should leave the host flag of a version that keeps every copy', () => {
      const hostVersion = mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['host'] });
      const otherVersion = mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe1'] });

      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': { dirty: false, versions: [hostVersion, otherVersion] } },
      });

      externalsRepo.removeFromAllScopes(new Set(['team/mfe1']));

      expect(externalsRepo.tryGet('dep-a').get()!.versions[0]!.host).toBe(true);
    });

    // A non-host version is untouched: the rule only reads `remotes[0]` where the flag says it is the host.
    it('should not flag a version that never had a host', () => {
      const version = mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['team/mfe1', 'team/mfe2'] });

      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': { dirty: false, versions: [version] } },
      });

      externalsRepo.removeFromAllScopes(new Set(['team/mfe1']));

      expect(externalsRepo.tryGet('dep-a').get()!.versions[0]!.host).toBe(false);
    });

    it('should remove a batch of remotes in one traversal', () => {
      const versionA1 = mockVersion.shared(v2_1_2, 'dep-a', {
        remotes: ['team/mfe1', 'team/mfe2', 'team/mfe3'],
      });
      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': { dirty: false, versions: [versionA1] } },
      });

      // Every record is tested against the batch exactly once per traversal, so the lookup count
      // is the traversal count: one pass tests 3, a call per remote would test 3 + 1.
      const remoteNames = new Set(['team/mfe1', 'team/mfe2']);
      const has = remoteNames.has.bind(remoteNames);
      let lookups = 0;
      remoteNames.has = (name: string) => {
        lookups++;
        return has(name);
      };

      externalsRepo.removeFromAllScopes(remoteNames);

      expect(lookups).toBe(3);
      expect(externalsRepo.getFromScope()['dep-a']!.versions[0]!.remotes).toEqual([
        versionA1.remotes[2],
      ]);
    });

    it('should remove versions emptied by any member of the batch', () => {
      const versionA1 = mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['team/mfe1'] });
      const versionA2 = mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe2'] });
      const versionD1 = mockVersion.shared(v2_1_2, 'dep-d', { remotes: ['team/mfe3'] });

      const { externalsRepo, stored, cache } = setupWithCache({
        [GLOBAL_SCOPE]: {
          'dep-a': { dirty: false, versions: [versionA1, versionA2] },
          'dep-d': { dirty: false, versions: [versionD1] },
        },
      });

      externalsRepo.removeFromAllScopes(new Set(['team/mfe1', 'team/mfe3']));
      cache.commit();

      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: {
          'dep-a': { dirty: true, versions: [versionA2] },
        },
      });
    });

    it('should not traverse the graph for an empty batch', () => {
      const { entry, externalsRepo, cache } = setupWithCache({
        [GLOBAL_SCOPE]: {
          'dep-a': {
            dirty: false,
            versions: [mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe1'] })],
          },
        },
      });

      externalsRepo.removeFromAllScopes(new Set());
      cache.commit();

      expect(entry.set).not.toHaveBeenCalled();
    });

    it('should remove an externals if all versions are gone', () => {
      const versionC1 = mockVersion.shared(v2_1_2, 'dep-c', { remotes: ['team/mfe1'] });
      const versionD1 = mockVersion.shared(v2_1_2, 'dep-d', {
        remotes: ['team/mfe2', 'team/mfe3'],
      });

      const { externalsRepo, stored, cache } = setupWithCache({
        [GLOBAL_SCOPE]: {
          'dep-c': { dirty: false, versions: [versionC1] },
          'dep-d': { dirty: false, versions: [versionD1] },
        },
      });

      externalsRepo.removeFromAllScopes(new Set(['team/mfe1']));
      cache.commit();

      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: {
          'dep-d': { dirty: false, versions: [versionD1] },
        },
      });
    });
    // A pool's stored name is the only trace of its membership once a member is gone, and a deleted
    // external is no member any more: marking its same-named survivors dirty makes the next init re-elect
    // every pool of that scope. Only survivors in the same scope are marked; a lost copy alone already
    // dirties its own external.
    it('should mark the same-pool survivors of a deleted external dirty, in that scope only', () => {
      const only = (name: string, remote: string, poolName?: string): SharedExternal => ({
        dirty: false,
        ...(poolName === undefined ? {} : { poolName }),
        versions: [mockVersion.shared(v2_1_2, name, { remotes: [remote] })],
      });
      const shared = (name: string, poolName: string): SharedExternal => ({
        dirty: false,
        poolName,
        versions: [mockVersion.shared(v2_1_2, name, { remotes: ['team/mfe1', 'team/mfe2'] })],
      });

      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: {
          gone: only('gone', 'team/mfe1', 'P'),
          sibling: only('sibling', 'team/mfe2', 'P'),
          other: only('other', 'team/mfe2', 'Q'),
          unnamed: only('unnamed', 'team/mfe2'),
          // Loses a copy but survives: dirty itself, yet its own pool `R` is not dragged in here.
          trimmed: shared('trimmed', 'R'),
          'trimmed-sibling': only('trimmed-sibling', 'team/mfe2', 'R'),
        },
        team: {
          'elsewhere-sibling': only('elsewhere-sibling', 'team/mfe2', 'P'),
        },
      });

      externalsRepo.removeFromAllScopes(new Set(['team/mfe1']));

      const dirty = (scope: string) =>
        Object.fromEntries(
          Object.entries(externalsRepo.getFromScope(scope)).map(([name, e]) => [name, e.dirty])
        );
      expect(dirty(GLOBAL_SCOPE)).toEqual({
        sibling: true,
        other: false,
        unnamed: false,
        trimmed: true,
        'trimmed-sibling': false,
      });
      expect(dirty('team')).toEqual({ 'elsewhere-sibling': false });
    });
  });

  describe('commit', () => {
    it('should persist the cache after a mutation', () => {
      const { entry, externalsRepo, cache } = setupWithCache({ [GLOBAL_SCOPE]: {} });

      externalsRepo.addOrUpdate('dep-a', mockExternal_A());
      cache.commit();

      expect(entry.set).toHaveBeenCalledTimes(1);
    });

    it('should not persist the cache when nothing changed', () => {
      const { entry, externalsRepo, cache } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
      });

      externalsRepo.getFromScope();
      externalsRepo.tryGet('dep-a');
      externalsRepo.getScopes();
      cache.commit();

      expect(entry.set).not.toHaveBeenCalled();
    });

    it('should not persist the cache when removing an unknown remote', () => {
      const { entry, externalsRepo, cache } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
      });

      externalsRepo.removeFromAllScopes(new Set(['team/mfe-unknown']));
      cache.commit();

      expect(entry.set).not.toHaveBeenCalled();
    });

    it('should persist the cache after removing a known remote', () => {
      const { entry, externalsRepo, cache } = setupWithCache({
        [GLOBAL_SCOPE]: {
          'dep-a': {
            dirty: false,
            versions: [mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe1'] })],
          },
        },
      });

      externalsRepo.removeFromAllScopes(new Set(['team/mfe1']));
      cache.commit();

      expect(entry.set).toHaveBeenCalledTimes(1);
    });

    it('should not persist the cache twice without a new mutation', () => {
      const { entry, externalsRepo, cache } = setupWithCache({ [GLOBAL_SCOPE]: {} });

      externalsRepo.addOrUpdate('dep-a', mockExternal_A());
      cache.commit();
      cache.commit();

      expect(entry.set).toHaveBeenCalledTimes(1);
    });
  });

  // A failed load hands its edits back: the cache returns to what storage last received.
  describe('rollback', () => {
    it('should restore the last commit after an uncommitted write', () => {
      const { externalsRepo, cache } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
      });
      externalsRepo.addOrUpdate('dep-b', mockExternal_B());
      cache.commit();

      externalsRepo.addOrUpdate('dep-c', mockExternal_A(), 'custom-scope');
      cache.rollback();

      expect(externalsRepo.getScopes()).toEqual([GLOBAL_SCOPE]);
      expect(externalsRepo.getFromScope()).toEqual({
        'dep-a': mockExternal_A(),
        'dep-b': mockExternal_B(),
      });
    });

    // update-cache and determine edit the record tryGet returns before writing it back.
    it('should restore a record changed in place through tryGet', () => {
      const { externalsRepo, cache } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': mockExternal_A() },
      });

      const record = externalsRepo.tryGet('dep-a').get()!;
      record.dirty = true;
      record.versions.push(mockVersion.shared(v2_2_1, 'dep-a', { remotes: ['team/mfe9'] }));
      externalsRepo.addOrUpdate('dep-a', record);
      cache.rollback();

      expect(externalsRepo.tryGet('dep-a').get()).toEqual(mockExternal_A());
    });

    it('should restore what removeFromAllScopes evicted', () => {
      const stored = {
        [GLOBAL_SCOPE]: {
          'dep-a': {
            dirty: false,
            versions: [
              mockVersion.shared(v2_1_2, 'dep-a', { remotes: ['team/mfe1'] }),
              mockVersion.shared(v2_1_1, 'dep-a', { remotes: ['team/mfe2'] }),
            ],
          },
          'dep-d': {
            dirty: false,
            versions: [mockVersion.shared(v2_1_2, 'dep-d', { remotes: ['team/mfe1'] })],
          },
        },
      };
      const { externalsRepo, cache } = setupWithCache(structuredClone(stored));

      externalsRepo.removeFromAllScopes(new Set(['team/mfe1']));
      cache.rollback();

      expect(externalsRepo.getFromScope()).toEqual(stored[GLOBAL_SCOPE]);
    });

    it('should fall back to an empty global scope when nothing was committed', () => {
      const mockStorageEntry = createStorageHandlerMock({});
      const { sharedExternalsRepo: externalsRepo, cache } = createCacheStore({
        storage: mockStorageEntry,
        clearStorage: false,
      });

      externalsRepo.addOrUpdate('dep-a', mockExternal_A(), 'custom-scope');
      cache.rollback();

      expect(externalsRepo.getScopes()).toEqual([GLOBAL_SCOPE]);
      expect(externalsRepo.getFromScope()).toEqual({});
    });

    it('should not persist the dropped edit on the next commit', () => {
      const { externalsRepo, entry, cache } = setupWithCache({ [GLOBAL_SCOPE]: {} });

      externalsRepo.addOrUpdate('dep-a', mockExternal_A());
      cache.rollback();
      cache.commit();

      expect(entry.set).not.toHaveBeenCalled();
    });

    it('should persist a write made after the rollback once it is committed', () => {
      const { externalsRepo, stored, cache } = setupWithCache({ [GLOBAL_SCOPE]: {} });

      externalsRepo.addOrUpdate('dep-a', mockExternal_A());
      cache.rollback();
      externalsRepo.addOrUpdate('dep-b', mockExternal_B());

      expect(stored()).toEqual({ [GLOBAL_SCOPE]: {} });

      cache.commit();

      expect(stored()).toEqual({
        [GLOBAL_SCOPE]: { 'dep-b': mockExternal_B() },
      });
    });
  });

  // The serving-build step skips a scope nothing wrote; this is how it knows what this page wrote.
  describe('uncommittedScopes', () => {
    const version = (remotes: string[]) => mockVersion.shared(v2_1_2, 'dep-a', { remotes });

    it('should mark only the scope a write lands in', () => {
      const { externalsRepo } = setupWithCache({ [GLOBAL_SCOPE]: {}, team: {} });

      externalsRepo.addOrUpdate('dep-a', mockExternal_A(), 'team');

      expect(externalsRepo.uncommittedScopes()).toEqual(['team']);
    });

    it('should mark the global scope for a write without one', () => {
      const { externalsRepo } = setupWithCache({ [GLOBAL_SCOPE]: {}, team: {} });

      externalsRepo.addOrUpdate('dep-a', mockExternal_A());

      expect(externalsRepo.uncommittedScopes()).toEqual([GLOBAL_SCOPE]);
    });

    it('should mark each scope a removal trims, and no other', () => {
      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': { dirty: false, versions: [version(['mfe2'])] } },
        team: { 'dep-a': { dirty: false, versions: [version(['mfe1', 'mfe2'])] } },
        other: { 'dep-a': { dirty: false, versions: [version(['mfe2'])] } },
      });

      externalsRepo.removeFromAllScopes(new Set(['mfe1']));

      expect(externalsRepo.uncommittedScopes()).toEqual(['team']);
    });

    // The external is gone, so nothing is left in the scope to say it changed.
    it('should mark the scope of an external a removal deletes', () => {
      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: {},
        team: { 'dep-a': { dirty: false, versions: [version(['mfe1'])] } },
      });

      externalsRepo.removeFromAllScopes(new Set(['mfe1']));

      expect(externalsRepo.getFromScope('team')).toEqual({});
      expect(externalsRepo.uncommittedScopes()).toEqual(['team']);
    });

    it('should mark nothing for a removal that finds no copy', () => {
      const { externalsRepo } = setupWithCache({
        [GLOBAL_SCOPE]: { 'dep-a': { dirty: false, versions: [version(['mfe2'])] } },
      });

      externalsRepo.removeFromAllScopes(new Set(['mfe1']));

      expect(externalsRepo.uncommittedScopes()).toEqual([]);
    });

    it.each(['commit', 'rollback'] as const)('should clear every mark on %s', action => {
      const { externalsRepo, cache } = setupWithCache({ [GLOBAL_SCOPE]: {} });
      externalsRepo.addOrUpdate('dep-a', mockExternal_A());
      externalsRepo.addOrUpdate('dep-b', mockExternal_B(), 'team');

      cache[action]();

      expect(externalsRepo.uncommittedScopes()).toEqual([]);
    });
  });

  // A runtime load decides no serving build; these scopes tell the next page's init where to decide one.
  describe('undecided scopes', () => {
    const setup = (undecidedScopes: string[] = []) => {
      const mockStorage: Record<string, any> = { cache: cacheDocument({ undecidedScopes }) };
      const handler = createStorageHandlerMock(mockStorage);
      const { sharedExternalsRepo: externalsRepo, cache } = createCacheStore({
        storage: handler,
        clearStorage: false,
      });
      return { mockStorage, externalsRepo, cache, entry: handler.mock.results[0]!.value };
    };

    it('should read the scopes an earlier page stored', () => {
      const { externalsRepo } = setup(['team']);

      expect(externalsRepo.isUndecided('team')).toBe(true);
      expect(externalsRepo.isUndecided(GLOBAL_SCOPE)).toBe(false);
    });

    it('should store marked scopes on commit', () => {
      const { externalsRepo, mockStorage, cache } = setup();

      externalsRepo.markUndecided(GLOBAL_SCOPE);
      externalsRepo.markUndecided('team');
      expect(mockStorage['cache'].undecidedScopes).toEqual([]);
      cache.commit();

      expect(mockStorage['cache']).toEqual(
        cacheDocument({ undecidedScopes: [GLOBAL_SCOPE, 'team'] })
      );
    });

    it('should store a decided scope as unmarked', () => {
      const { externalsRepo, mockStorage, cache } = setup([GLOBAL_SCOPE, 'team']);

      externalsRepo.markDecided('team');
      cache.commit();

      expect(mockStorage['cache']).toEqual(cacheDocument({ undecidedScopes: [GLOBAL_SCOPE] }));
    });

    it('should not write when no mark changed', () => {
      const { externalsRepo, entry, cache } = setup(['team']);

      externalsRepo.markUndecided('team');
      externalsRepo.markDecided(GLOBAL_SCOPE);
      cache.commit();

      expect(entry.set).not.toHaveBeenCalled();
    });

    it('should restore only the stored scopes on rollback', () => {
      const { externalsRepo, entry, cache } = setup(['team']);

      externalsRepo.markUndecided(GLOBAL_SCOPE);
      externalsRepo.markDecided('team');
      cache.rollback();
      cache.commit();

      expect(externalsRepo.isUndecided(GLOBAL_SCOPE)).toBe(false);
      expect(externalsRepo.isUndecided('team')).toBe(true);
      expect(entry.set).not.toHaveBeenCalled();
    });

    // Records and marks are one write: a cleared mark never lands over stale records.
    it('should leave the stored document as it was when the write fails', () => {
      const { externalsRepo, mockStorage, entry, cache } = setup(['team']);
      vi.mocked(entry.set).mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });

      externalsRepo.addOrUpdate('dep-a', mockExternal_A(), 'team');
      externalsRepo.markDecided('team');

      expect(() => cache.commit()).toThrow('QuotaExceededError');
      expect(mockStorage['cache']).toEqual(cacheDocument({ undecidedScopes: ['team'] }));
    });

    it('should clear the stored scopes with the externals', () => {
      const mockStorage: Record<string, unknown> = {
        cache: cacheDocument({ undecidedScopes: ['team'] }),
      };
      const { sharedExternalsRepo: externalsRepo } = createCacheStore({
        storage: createStorageHandlerMock(mockStorage),
        clearStorage: true,
      });

      expect(externalsRepo.isUndecided('team')).toBe(false);
      expect(mockStorage['cache']).toEqual(cacheDocument());
    });
  });
});
