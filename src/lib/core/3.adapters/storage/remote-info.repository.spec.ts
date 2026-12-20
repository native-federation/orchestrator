import { createCacheStore } from './cache.store';
import { Optional } from 'lib/utils/optional';
import { createStorageHandlerMock } from 'lib/testing/handlers/storage.mock';
import { StorageConfig } from 'lib/core/2.app/config';
import type { RemoteInfo } from 'lib/core/1.domain';
import {
  mockRemoteInfo_MFE1,
  mockRemoteInfo_MFE2,
} from 'lib/testing/domain/remote-info/remote-info.mock';
import { mockScopeUrl_MFE1 } from 'lib/testing/domain/scope-url.mock';
import { cacheDocument } from 'lib/testing/stored-state';

describe('createRemoteInfoRepository', () => {
  const setupWithCache = (storage: any) => {
    const mockStorage: Record<string, any> =
      storage === undefined ? {} : { cache: cacheDocument({ remotes: storage }) };
    const mockStorageEntry = createStorageHandlerMock(mockStorage);

    const mockConfig: StorageConfig = {
      storage: mockStorageEntry,
      clearStorage: false,
    };
    const { remoteInfoRepo, cache } = createCacheStore(mockConfig);
    const entry = mockStorageEntry.mock.results[0]!.value;
    const stored = () => mockStorage['cache']?.remotes;
    return { stored, mockStorageEntry, remoteInfoRepo, entry, cache };
  };

  describe('initialization', () => {
    it('should not write to storage before a mutation is committed', () => {
      const { stored, remoteInfoRepo, cache } = setupWithCache(undefined);

      cache.commit();

      expect(stored()).toBeUndefined();
      expect(remoteInfoRepo.getAll()).toEqual({});
    });

    it('should reset cache when in config', () => {
      const mockStorage = {
        cache: cacheDocument({ remotes: { 'team/mfe1': mockRemoteInfo_MFE1() } }),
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

  describe('contains', () => {
    it('should return false when empty', () => {
      const { remoteInfoRepo } = setupWithCache({});

      const result = remoteInfoRepo.contains('team/mfe1');

      expect(result).toBe(false);
    });

    it('should return true when exists', () => {
      const { remoteInfoRepo } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
      });

      const result = remoteInfoRepo.contains('team/mfe1');

      expect(result).toBe(true);
    });

    it('should return false when entry doesnt exist', () => {
      const { remoteInfoRepo } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
      });

      const result = remoteInfoRepo.contains('team/mfe2');

      expect(result).toBe(false);
    });

    it('should return false when entry is lost', () => {
      const { remoteInfoRepo } = setupWithCache({});

      const result = remoteInfoRepo.contains('team/mfe2');

      expect(result).toBe(false);
    });
  });

  describe('addOrUpdate', () => {
    it('should not alter storage if not committed', () => {
      const { remoteInfoRepo, stored } = setupWithCache({});

      remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo_MFE1());

      expect(stored()).toEqual({});
    });

    it('should update changes after commit', () => {
      const { remoteInfoRepo, stored, cache } = setupWithCache({});

      remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo_MFE1());
      expect(stored()).toEqual({});

      cache.commit();
      expect(stored()).toEqual({ 'team/mfe1': mockRemoteInfo_MFE1() });
    });

    it('should update if not in list', () => {
      const { remoteInfoRepo, stored, cache } = setupWithCache({
        'team/mfe1': 'MOCK_REMOTE_INFO',
      });

      remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo_MFE1());
      cache.commit();

      expect(stored()['team/mfe1']).toEqual(mockRemoteInfo_MFE1());
    });

    it('should not affect other entries', () => {
      const { remoteInfoRepo, stored, cache } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
      });

      remoteInfoRepo.addOrUpdate('team/mfe2', mockRemoteInfo_MFE2());
      cache.commit();

      expect(stored()['team/mfe1']).toEqual(mockRemoteInfo_MFE1());
      expect(stored()['team/mfe2']).toEqual(mockRemoteInfo_MFE2());
    });

    it('should return the repository instance for chaining', () => {
      const { remoteInfoRepo } = setupWithCache({});
      const result = remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo_MFE1());
      expect(result).toBe(remoteInfoRepo);
    });
  });
  describe('tryGet', () => {
    it('should return the scopeUrl', () => {
      const { remoteInfoRepo } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
      });

      const actual: Optional<RemoteInfo> = remoteInfoRepo.tryGet('team/mfe1');

      expect(actual.isPresent()).toBe(true);
      expect(actual.get()).toEqual({
        exposes: [{ file: 'component-a.js', moduleName: './wc-comp-a' }],
        remoteEntryUrl: 'http://my.service/mfe1/remoteEntry.json',
        scopeUrl: 'http://my.service/mfe1/',
      });
    });

    it('should return an empty optional if the remote is not registered.', () => {
      const { remoteInfoRepo } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
      });

      const actual: Optional<RemoteInfo> = remoteInfoRepo.tryGet('team/mfe2');

      expect(actual.isPresent()).toBe(false);
    });
  });

  describe('getModuleEagerChunkUrls', () => {
    const withChunks = (eagerChunks?: string[]): RemoteInfo => ({
      remoteEntryUrl: mockScopeUrl_MFE1({ file: 'remoteEntry.json' }),
      scopeUrl: mockScopeUrl_MFE1(),
      exposes: [
        { moduleName: './wc-comp-a', file: 'component-a.js', ...(eagerChunks && { eagerChunks }) },
      ],
    });

    // Joined like tryGetModule, so each URL is exactly what the module's import requests. The lazy row is the
    // module's own import()'s to fetch, so it is not listed.
    it('returns the eager chunk URLs under the remote scope', () => {
      const { remoteInfoRepo } = setupWithCache({
        'team/mfe1': withChunks(['chunk-A.js', 'chunk-B.js']),
      });

      expect(remoteInfoRepo.getModuleEagerChunkUrls('team/mfe1', './wc-comp-a')).toEqual([
        `${mockScopeUrl_MFE1()}chunk-A.js`,
        `${mockScopeUrl_MFE1()}chunk-B.js`,
      ]);
    });

    it.each([
      ['a module without chunks', 'team/mfe1', './wc-comp-a'],
      ['an unknown module', 'team/mfe1', './wc-comp-c'],
      ['an unknown remote', 'team/mfe9', './wc-comp-a'],
    ])('returns nothing for %s', (_name, remote, module) => {
      const { remoteInfoRepo } = setupWithCache({ 'team/mfe1': withChunks() });

      expect(remoteInfoRepo.getModuleEagerChunkUrls(remote, module)).toEqual([]);
    });
  });

  describe('tryGetModule', () => {
    it('should return the exposed module', () => {
      const { remoteInfoRepo } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
      });

      const actual: Optional<string> = remoteInfoRepo.tryGetModule('team/mfe1', './wc-comp-a');

      expect(actual.isPresent()).toBe(true);
      expect(actual.get()).toEqual(`${mockScopeUrl_MFE1()}component-a.js`);
    });

    it('should return empty optional if module doesnt exist', () => {
      const { remoteInfoRepo } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
      });

      const actual: Optional<string> = remoteInfoRepo.tryGetModule('team/mfe1', './wc-comp-c');

      expect(actual.isPresent()).toBe(false);
    });

    it('should return empty optional if remote-info doesnt exist', () => {
      const { remoteInfoRepo } = setupWithCache({});

      const actual: Optional<string> = remoteInfoRepo.tryGetModule('team/mfe1', './wc-comp-a');

      expect(actual.isPresent()).toBe(false);
    });
  });

  describe('getAll', () => {
    it('should return all remote infos from the cache', () => {
      const { remoteInfoRepo } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
        'team/mfe2': mockRemoteInfo_MFE2(),
      });

      const allRemoteInfos = remoteInfoRepo.getAll();

      expect(allRemoteInfos).toEqual({
        'team/mfe1': mockRemoteInfo_MFE1(),
        'team/mfe2': mockRemoteInfo_MFE2(),
      });
    });

    it('should return an empty object if no remote infos are cached', () => {
      const { remoteInfoRepo } = setupWithCache({});
      const allRemoteInfos = remoteInfoRepo.getAll();
      expect(allRemoteInfos).toEqual({});
    });
  });

  describe('remove', () => {
    it('should remove a remoteEntry scope from the cache', () => {
      const { remoteInfoRepo, stored, cache } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
      });

      remoteInfoRepo.remove('team/mfe1');
      cache.commit();

      expect(stored()).toEqual({});
    });

    it('should not remove other remoteEntry scope', () => {
      const { remoteInfoRepo, stored, cache } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
        'team/mfe2': mockRemoteInfo_MFE2(),
      });

      remoteInfoRepo.remove('team/mfe1');
      cache.commit();

      expect(stored()).toEqual({
        'team/mfe2': mockRemoteInfo_MFE2(),
      });
    });

    it('should return the repository instance for chaining', () => {
      const { remoteInfoRepo } = setupWithCache({});
      const result = remoteInfoRepo.remove('scope-a');
      expect(result).toBe(remoteInfoRepo);
    });
  });

  describe('commit', () => {
    it('should persist the cache after a mutation', () => {
      const { entry, remoteInfoRepo, cache } = setupWithCache({});

      remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo_MFE1());
      cache.commit();

      expect(entry.set).toHaveBeenCalledTimes(1);
    });

    it('should not persist the cache when nothing changed', () => {
      const { entry, remoteInfoRepo, cache } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
      });

      remoteInfoRepo.tryGet('team/mfe1');
      remoteInfoRepo.getAll();
      cache.commit();

      expect(entry.set).not.toHaveBeenCalled();
    });

    it('should not persist the cache when removing an unknown remote', () => {
      const { entry, remoteInfoRepo, cache } = setupWithCache({
        'team/mfe1': mockRemoteInfo_MFE1(),
      });

      remoteInfoRepo.remove('team/mfe2');
      cache.commit();

      expect(entry.set).not.toHaveBeenCalled();
    });

    it('should not persist the cache twice without a new mutation', () => {
      const { entry, remoteInfoRepo, cache } = setupWithCache({});

      remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo_MFE1());
      cache.commit();
      cache.commit();

      expect(entry.set).toHaveBeenCalledTimes(1);
    });
  });

  // A failed load hands its edits back: the cache returns to what storage last received.
  describe('rollback', () => {
    it('should restore the last commit after an uncommitted write', () => {
      const { remoteInfoRepo, cache } = setupWithCache({ 'team/mfe1': mockRemoteInfo_MFE1() });
      remoteInfoRepo.addOrUpdate('team/mfe2', mockRemoteInfo_MFE2());
      cache.commit();

      remoteInfoRepo.addOrUpdate('team/mfe3', mockRemoteInfo_MFE1());
      cache.rollback();

      expect(remoteInfoRepo.getAll()).toEqual({
        'team/mfe1': mockRemoteInfo_MFE1(),
        'team/mfe2': mockRemoteInfo_MFE2(),
      });
    });

    it('should restore the last commit after an uncommitted remove', () => {
      const { remoteInfoRepo, cache } = setupWithCache({ 'team/mfe1': mockRemoteInfo_MFE1() });

      remoteInfoRepo.remove('team/mfe1');
      cache.rollback();

      expect(remoteInfoRepo.tryGet('team/mfe1').get()).toEqual(mockRemoteInfo_MFE1());
    });

    it('should restore a record changed in place through tryGet', () => {
      const { remoteInfoRepo, cache } = setupWithCache({ 'team/mfe1': mockRemoteInfo_MFE1() });

      remoteInfoRepo.tryGet('team/mfe1').get()!.exposes.push({ moduleName: './X', file: 'x.js' });
      cache.rollback();

      expect(remoteInfoRepo.tryGet('team/mfe1').get()).toEqual(mockRemoteInfo_MFE1());
    });

    it('should fall back to an empty cache when nothing was committed', () => {
      const { remoteInfoRepo, cache } = setupWithCache(undefined);

      remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo_MFE1());
      cache.rollback();

      expect(remoteInfoRepo.getAll()).toEqual({});
    });

    it('should not persist the dropped edit on the next commit', () => {
      const { remoteInfoRepo, entry, cache } = setupWithCache({});

      remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo_MFE1());
      cache.rollback();
      cache.commit();

      expect(entry.set).not.toHaveBeenCalled();
    });

    it('should persist a write made after the rollback once it is committed', () => {
      const { remoteInfoRepo, stored, cache } = setupWithCache({});

      remoteInfoRepo.addOrUpdate('team/mfe1', mockRemoteInfo_MFE1());
      cache.rollback();
      remoteInfoRepo.addOrUpdate('team/mfe2', mockRemoteInfo_MFE2());

      expect(stored()).toEqual({});

      cache.commit();

      expect(stored()).toEqual({ 'team/mfe2': mockRemoteInfo_MFE2() });
    });
  });
});
