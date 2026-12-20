import { describe, it, expect, beforeEach } from 'vitest';
import { createStorageConfig } from './storage.config';
import { globalThisStorageEntry } from './global-this.storage';
import { createCacheStore } from 'lib/core/3.adapters/storage/cache.store';
import { createMockLogHandler } from 'lib/testing/handlers/log.handler';
import { cacheDocument } from 'lib/testing/stored-state';
import type { StorageConfig, StorageEntryCreator } from 'lib/core/2.app/config/storage.contract';
import { mockRemoteInfo } from 'lib/testing/domain/remote-info/remote-info.mock';

const NAMESPACE = '__NF_STORAGE_CONFIG_SPEC__';
const raw = () => (globalThis as unknown as Record<string, Record<string, unknown>>)[NAMESPACE]!;
// The backend keeps JSON text.
const stored = (key: string) => {
  const value = raw()[key];
  return typeof value === 'string' ? JSON.parse(value) : value;
};
const seed = (key: string, value: unknown) => (raw()[key] = JSON.stringify(value));
const create = (clearStorage?: boolean) =>
  createStorageConfig(
    {
      storage: globalThisStorageEntry,
      storageNamespace: NAMESPACE,
      exposeStorageGetter: false,
      clearStorage,
    },
    createMockLogHandler()
  );

const seedCache = (fields: object = {}) => {
  (globalThis as unknown as Record<string, unknown>)[NAMESPACE] = {};
  seed(
    'cache',
    cacheDocument({
      remotes: { 'team/mfe1': mockRemoteInfo('http://mfe1/') },
      ...fields,
    })
  );
};

const coldInit = (config: StorageConfig) => {
  const { sharedExternalsRepo, remoteInfoRepo } = createCacheStore(config);
  expect(sharedExternalsRepo.getFromScope()).toEqual({});
  // The remotes go too, or a warm init would skip refetching them and never refill the externals.
  expect(remoteInfoRepo.tryGet('team/mfe1').isPresent()).toBe(false);
};

describe('createStorageConfig: write failures', () => {
  // A custom storage over the same globalThis namespace whose writes throw for the listed keys. A plain Error
  // rather than a DOMException pins that any failed write is handled, not only a quota error. Like a full
  // storage it still takes the `null` that frees the cache, unless `failNull` is set.
  const failing = new Set<string>();
  let failNull = false;
  const failingStorage: StorageEntryCreator = namespace => {
    const inner = globalThisStorageEntry(namespace);
    return <T>(key: string, initialValue: T) => {
      const entry = inner(key, initialValue);
      const guard = (value: unknown) => {
        if (failing.has(key) && (value !== null || failNull))
          throw new Error(`cannot write ${key}`);
      };
      return {
        get: entry.get,
        set: (value: T) => (guard(value), entry.set(value)),
        clear: () => (guard(initialValue), entry.clear()),
      };
    };
  };

  let log: ReturnType<typeof createMockLogHandler>;
  const createFailing = () =>
    createStorageConfig(
      { storage: failingStorage, storageNamespace: NAMESPACE, exposeStorageGetter: false },
      log
    );
  const mfe2 = mockRemoteInfo('http://mfe2/');
  const commitMfe2 = (config: StorageConfig) => {
    const { remoteInfoRepo, cache } = createCacheStore(config);
    remoteInfoRepo.addOrUpdate('team/mfe2', mfe2);
    cache.commit();
    return { remoteInfoRepo, cache };
  };

  beforeEach(() => {
    delete (globalThis as unknown as Record<string, unknown>)[NAMESPACE];
    failing.clear();
    failNull = false;
    log = createMockLogHandler();
    seedCache();
  });

  it('keeps the value that failed to persist, on a store opened before the failure', () => {
    const { remoteInfoRepo: remotes, cache } = createCacheStore(createFailing());
    failing.add('cache');
    failNull = true;
    remotes.addOrUpdate('team/mfe2', mfe2);

    expect(() => cache.commit()).not.toThrow();

    expect(Object.keys(stored('cache').remotes)).toEqual(['team/mfe1']);
    cache.rollback();
    expect(remotes.contains('team/mfe2')).toBe(true);
  });

  // Read back from memory, a value has the shape the storage would have returned: here no undefined field.
  it('returns a value that failed to persist as the storage would have', () => {
    const config = createFailing();
    failing.add('cache');
    const value = { 'team/mfe2': { scopeUrl: 'http://mfe2/', exposes: [], version: undefined } };
    const backend = globalThisStorageEntry(`${NAMESPACE}_BACKEND`)('cache', {});

    config.storage('cache', {}).set(value);
    backend.set(value);

    expect(config.storage('cache', {}).get()).toStrictEqual(backend.get());
    expect(backend.get()).toStrictEqual({ 'team/mfe2': { scopeUrl: 'http://mfe2/', exposes: [] } });
  });

  it('frees the cache, so the next page starts cold', () => {
    failing.add('cache');
    commitMfe2(createFailing());

    expect(stored('cache')).toBeNull();
    failing.clear();
    coldInit(create());
  });

  it('keeps every later write in memory, so nothing stores the cache again', () => {
    failing.add('cache');
    const { remoteInfoRepo, cache } = commitMfe2(createFailing());
    failing.clear();

    remoteInfoRepo.addOrUpdate('team/mfe3', mfe2);
    cache.commit();
    cache.rollback();

    expect(stored('cache')).toBeNull();
    expect(remoteInfoRepo.contains('team/mfe3')).toBe(true);
    coldInit(create());
  });

  it('warns once, at the commit step, with the key and the error', () => {
    failing.add('cache');
    const { remoteInfoRepo, cache } = commitMfe2(createFailing());
    remoteInfoRepo.addOrUpdate('team/mfe3', mfe2);
    cache.commit();

    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      5,
      "Could not save 'cache' to storage; this page runs from memory and the next page starts without a cache.",
      new Error('cannot write cache')
    );
  });

  it('swallows a failing invalidation write', () => {
    failing.add('cache');
    failNull = true;

    expect(() => commitMfe2(createFailing())).not.toThrow();
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('survives a failing write when it drops a stale cache, and still runs cold', () => {
    seedCache({ version: '0.0.1' });
    failing.add('cache');

    coldInit(createFailing());

    expect(log.warn).toHaveBeenCalledWith(5, expect.stringContaining("'cache'"), expect.any(Error));
  });
});
