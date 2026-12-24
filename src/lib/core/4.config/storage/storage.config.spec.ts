import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createStorageConfig } from './storage.config';
import { globalThisStorageEntry } from './global-this.storage';
import { localStorageEntry } from './local.storage';
import { sessionStorageEntry } from './session.storage';
import { createCacheStore } from 'lib/core/3.adapters/storage/cache.store';
import { createMockLogHandler } from 'lib/testing/handlers/log.handler';
import { cacheDocument } from 'lib/testing/stored-state';
import type {
  StorageConfig,
  StorageEntry,
  StorageEntryCreator,
} from 'lib/core/2.app/config/storage.contract';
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

describe('createStorageConfig: reads', () => {
  const NS = 'reads';
  const KEY = `${NS}.cache`;
  const config = (storage: StorageEntryCreator) =>
    createStorageConfig({ storage, storageNamespace: NS }, createMockLogHandler());
  const publishedCache = () => globalThis.__NF_ORCHESTRATOR__!.storage[NS]!.get!('cache');

  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    delete globalThis.__NF_ORCHESTRATOR__;
  });

  it("answers from this page's last read, not from another tab's write", () => {
    localStorage.setItem(KEY, '{"n":1}');
    const { storage } = config(localStorageEntry);
    storage('cache', null).get();

    localStorage.setItem(KEY, '{"n":2}');

    expect(storage('cache', null).get()).toEqual({ n: 1 });
  });

  it('returns a fresh copy from every read', () => {
    localStorage.setItem(KEY, '{"n":1}');
    const entry = config(localStorageEntry).storage<{ n: number } | null>('cache', null);

    entry.get()!.n = 2;
    entry.get()!.n = 3;

    expect(entry.get()).toEqual({ n: 1 });
  });

  // The devtools getter asks with `undefined`, the cache store with `null`.
  it.each<[string, StorageEntryCreator]>([
    ['localStorage', localStorageEntry],
    [
      'a custom storage',
      namespace => (key, initial) => ({ ...localStorageEntry(namespace)(key, initial) }),
    ],
  ])('answers with the initial value of the asking entry when %s held nothing', (_, creator) => {
    const { storage } = config(creator);

    expect(storage('cache', null).get()).toBeNull();
    expect(publishedCache()).toBeUndefined();
  });

  it('publishes what the storage holds after either of two inits writes', () => {
    const [first, second] = [config(globalThisStorageEntry), config(globalThisStorageEntry)];
    first.storage('cache', null).get();

    second.storage<unknown>('cache', null).set({ by: 'second' });
    expect(publishedCache()).toEqual({ by: 'second' });

    first.storage<unknown>('cache', null).set({ by: 'first' });
    expect(publishedCache()).toEqual({ by: 'first' });
  });

  it('publishes what the page holds in memory after a failed write', () => {
    const { storage } = config(localStorageEntry);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });

    storage<unknown>('cache', null).set({ n: 1 });

    expect(localStorage.getItem(KEY)).toBe('null');
    expect(publishedCache()).toEqual({ n: 1 });
  });

  it('reads again after a read that threw', () => {
    localStorage.setItem(KEY, '{');
    const entry = config(localStorageEntry).storage('cache', null);
    expect(() => entry.get()).toThrow(SyntaxError);

    localStorage.setItem(KEY, '{"n":1}');

    expect(entry.get()).toEqual({ n: 1 });
  });

  // The document is megabytes on a large page, so a second pass over it would slow every init.
  it.each<[string, StorageEntryCreator]>([
    ['globalThis', globalThisStorageEntry],
    ['localStorage', localStorageEntry],
    ['sessionStorage', sessionStorageEntry],
  ])('serializes once per write and never on a read (%s)', (_, storage) => {
    sessionStorage.clear();
    delete (globalThis as unknown as Record<string, unknown>)[NS];
    config(storage).storage<unknown>('cache', null).set({ n: 1 });
    const entry = config(storage).storage<unknown>('cache', null);
    const stringify = vi.spyOn(JSON, 'stringify');
    const parse = vi.spyOn(JSON, 'parse');

    entry.get();
    expect(parse).toHaveBeenCalledTimes(1);
    expect(stringify).not.toHaveBeenCalled();

    entry.set({ n: 2 });
    expect(stringify).toHaveBeenCalledTimes(1);
    expect(parse).toHaveBeenCalledTimes(1);
  });

  // Somebody else's `get` and `set` must run, however they are put around a built-in entry.
  const upper = (value: unknown) => JSON.parse(JSON.stringify(value).toUpperCase());
  it.each<[string, <T>(entry: StorageEntry<T>) => StorageEntry<T>]>([
    ['spreads', entry => ({ ...entry, set: value => entry.set(upper(value)) })],
    [
      'inherits from',
      entry => Object.assign(Object.create(entry), { set: (v: never) => entry.set(upper(v)) }),
    ],
    [
      'patches',
      entry => {
        const { set } = entry;
        entry.set = value => set(upper(value));
        return entry;
      },
    ],
  ])('keeps the `set` of a storage that %s a built-in entry', (_, wrap) => {
    const { storage } = config(namespace => (key, initialValue) => {
      return wrap(localStorageEntry(namespace)(key, initialValue));
    });

    storage<unknown>('cache', null).set({ a: 'b' });

    expect(localStorage.getItem(KEY)).toBe('{"A":"B"}');
  });
});
