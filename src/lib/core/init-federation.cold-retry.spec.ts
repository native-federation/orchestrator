import { initFederation } from './init-federation';
import { localStorageEntry, sessionStorageEntry } from './4.config/storage';
import type { FederationManifest, ImportMap } from './1.domain';
import type { NFOptions } from './2.app/config/config.contract';
import type { CacheDocument } from './3.adapters/storage/cache.store';
import { newPage } from 'lib/testing/new-page';
import { onWebStorage, readStored } from 'lib/testing/stored-state';

/**
 * A page that can't init on its stored cache starts once more without it, or that cache would keep every next page
 * out. What it stored is only replaced by an init that succeeds.
 */
describe('initFederation (an init that fails on a stored cache)', () => {
  const NS = 'retry';
  const MANIFEST_URL = 'http://cdn/manifest.json';
  const CONFLICT = "Could not pool 'fw' in scope __GLOBAL__.";

  const urlOf = (name: string, major: number) => `http://cdn/${name}/v${major}/remoteEntry.json`;
  const BROKEN_URL = 'http://cdn/broken/remoteEntry.json';

  // Every remote ships the framework packages of its major and accepts no other one.
  const entry = (name: string, major: number) => ({
    $version: 'v5',
    name,
    url: urlOf(name, major),
    exposes: [{ key: './x', outFileName: 'x.js' }],
    buildNotificationsEndpoint: 'events',
    shared: ['@fw/core', '@fw/forms'].map(packageName => ({
      packageName,
      singleton: true,
      strictVersion: true,
      requiredVersion: `^${major}.0.0`,
      version: `${major}.0.0`,
      pool: 'fw',
      entries: { [packageName]: `${packageName}.js` },
    })),
  });

  // Requests by url that fail: the next one only, or all of them.
  let failing: Map<string, 'once' | 'always'>;
  let maps: ImportMap[];

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    failing = new Map();
    maps = [];
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      const fails = failing.get(url);
      if (fails === 'once') failing.delete(url);
      if (fails) throw new Error('offline');
      // Without `shared` an entry fails halfway its processing, which rolls the page back.
      if (url === BROKEN_URL)
        return {
          ok: true,
          json: async () => ({ $version: 'v5', name: 'broken', url }),
        } as Response;
      const [, name, major] = /cdn\/(.+)\/v(\d+)\//.exec(url)!;
      return { ok: true, json: async () => entry(name!, Number(major)) } as Response;
    });
  });

  const fetched = () => vi.mocked(globalThis.fetch).mock.calls.map(([url]) => String(url));

  const initOnThisPage = (manifest: string | FederationManifest, options: NFOptions = {}) =>
    initFederation(manifest, {
      storage: sessionStorageEntry,
      storageNamespace: NS,
      strict: { strictExternalCompatibility: true },
      setImportMapFn: async map => {
        maps.push(map);
        return map;
      },
      loadModuleFn: async url => url,
      ...options,
    });

  const openPage: typeof initOnThisPage = (manifest, options) => {
    newPage();
    vi.mocked(globalThis.fetch).mockClear();
    maps = [];
    return initOnThisPage(manifest, options);
  };

  const v17 = { shell: urlOf('shell', 17) };
  const v18 = { shell: urlOf('shell', 18) };

  // The manifest never listed `lazy`, so no later manifest replaces it.
  const visitWithLazyRemote = async (options: NFOptions = {}) => {
    const page = await openPage(v17, options);
    await page.initRemoteEntry(urlOf('lazy', 17), 'lazy');
  };

  const storedText = () => sessionStorage.getItem(`${NS}.cache`);
  const stored = (storage: Storage = sessionStorage) => readStored(onWebStorage(storage, NS));
  const damage = (edit: (doc: CacheDocument) => void) => {
    const doc = JSON.parse(storedText()!);
    edit(doc);
    sessionStorage.setItem(`${NS}.cache`, JSON.stringify(doc));
  };

  it.each([
    ['sessionStorage', sessionStorageEntry, () => sessionStorage],
    ['localStorage', localStorageEntry, () => localStorage],
  ])('inits after a major upgrade of every remote, on %s', async (_, storage, webStorage) => {
    await visitWithLazyRemote({ storage });

    const page = await openPage(v18, { storage });

    expect(maps).toHaveLength(1);
    expect(maps[0]!.imports!['@fw/core']).toBe('http://cdn/shell/v18/@fw/core.js');
    expect(Object.keys(stored(webStorage()).remotes!)).toEqual(['shell']);

    await page.initRemoteEntry(urlOf('lazy', 18), 'lazy');
    expect(stored(webStorage()).remotes!['lazy']!.remoteEntryUrl).toBe(urlOf('lazy', 18));

    await openPage(v18, { storage });
    expect(fetched()).toEqual([]);
  });

  // `never` keeps the stored shell on 17 next to the new remote on 18, also when the manifest lists them all.
  it('inits when overrideCachedRemotes keeps a listed remote on its old build', async () => {
    const profile = { overrideCachedRemotes: 'never', mergeManifests: false } as const;
    await openPage(v17, { profile });

    await openPage({ ...v18, added: urlOf('added', 18) }, { profile });

    expect(maps).toHaveLength(1);
    expect(stored().remotes!['shell']!.remoteEntryUrl).toBe(v18.shell);
    expect(Object.keys(stored().remotes!)).toEqual(['shell', 'added']);
  });

  // With `mergeManifests: false` the stored rows are first read while the remotes are fetched.
  describe.each([true, false])('a damaged cache (mergeManifests: %s)', mergeManifests => {
    it.each<[string, (doc: CacheDocument) => void]>([
      ['a remote that is null', doc => (doc.remotes['x'] = null as never)],
      [
        'a shared external without versions',
        doc => {
          doc.shared['__GLOBAL__']!['x'] = {} as never;
          doc.remotes['gone'] = { ...doc.remotes['shell']!, remoteEntryUrl: 'http://gone/' };
        },
      ],
    ])('starts without %s', async (_, edit) => {
      await openPage(v17);
      const healthy = stored();
      damage(edit);

      await openPage(v17, { profile: { mergeManifests } });

      expect(stored()).toEqual(healthy);
    });
  });

  it('warns with the stored remotes and the first error before it starts again', async () => {
    await visitWithLazyRemote();
    const warn = vi.fn();
    const logger = { debug: vi.fn(), warn, error: vi.fn() };

    await openPage(v18, { logger, logLevel: 'warn' });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      0,
      'Init failed on the stored cache, starting again without it. Stored remotes: shell, lazy.',
      expect.objectContaining({ message: CONFLICT })
    );
  });

  it('tries a conflicting manifest once on a page without a cache', async () => {
    const logger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };

    await expect(
      openPage({ ...v18, other: urlOf('other', 17) }, { logger, logLevel: 'warn' })
    ).rejects.toThrow(CONFLICT);

    // A second try would fetch nothing, since the first one's remotes are still in memory, but it would warn.
    expect(logger.warn).not.toHaveBeenCalled();
    expect(fetched()).toHaveLength(2);
    expect(storedText()).toBeNull();
  });

  it('gives up after one retry, and leaves the stored cache as it was', async () => {
    await visitWithLazyRemote();
    const before = storedText();

    await expect(openPage({ ...v18, other: urlOf('other', 17) })).rejects.toThrow(CONFLICT);

    expect(fetched()).toHaveLength(4);
    expect(maps).toEqual([]);
    expect(storedText()).toBe(before);
  });

  describe('an outage', () => {
    it('does not start again when the manifest fails to load', async () => {
      await visitWithLazyRemote();
      const before = storedText();
      failing.set(MANIFEST_URL, 'always');

      await expect(openPage(MANIFEST_URL)).rejects.toThrow('Failed to fetch manifest');

      expect(fetched()).toEqual([MANIFEST_URL]);
      expect(storedText()).toBe(before);
    });

    it('does not start again when strictRemoteEntry refuses a remote that fails to load', async () => {
      await visitWithLazyRemote();
      const before = storedText();
      failing.set(v18.shell, 'always');

      await expect(openPage(v18, { strict: true })).rejects.toThrow(
        "Could not fetch remote 'shell'"
      );

      expect(fetched()).toEqual([v18.shell]);
      expect(storedText()).toBe(before);
    });

    it('rejects with the second error, and keeps the stored cache, when it starts during the retry', async () => {
      await visitWithLazyRemote();
      const before = storedText();
      const strict = { strictExternalCompatibility: true, strictRemoteEntry: true };
      const logger = {
        debug: vi.fn(),
        error: vi.fn(),
        warn: () => void failing.set(v18.shell, 'always'),
      };

      await expect(openPage(v18, { strict, logger, logLevel: 'warn' })).rejects.toThrow(
        "Could not fetch remote 'shell'"
      );

      expect(fetched()).toEqual([v18.shell, v18.shell]);
      expect(storedText()).toBe(before);
    });

    // The retry stores nothing of its own here, and must still replace the damaged cache.
    it('drops a damaged record for good when every remote is down', async () => {
      await openPage(v17);
      damage(doc => (doc.remotes['x'] = null as never));
      failing.set(v17.shell, 'always');

      const page = await openPage(v17);

      expect(page.failedRemotes.map(failed => failed.name)).toEqual(['shell']);
      expect(stored().remotes).toEqual({});
      await expect(page.initRemoteEntry(BROKEN_URL)).rejects.toThrow();
      expect(page.adapters.remoteInfoRepo.getAll()).toEqual({});
      expect(stored().remotes).toEqual({});
    });

    it('lists only the remotes that failed during the retry', async () => {
      await visitWithLazyRemote();
      failing.set(urlOf('first', 18), 'once');
      const logger = {
        debug: vi.fn(),
        error: vi.fn(),
        warn: (_: number, msg: string) => {
          if (msg.startsWith('Init failed')) failing.set(urlOf('second', 18), 'always');
        },
      };

      const page = await openPage(
        { ...v18, first: urlOf('first', 18), second: urlOf('second', 18) },
        { logger, logLevel: 'warn' }
      );

      expect(page.failedRemotes.map(failed => failed.name)).toEqual(['second']);
      expect(page.hasRemote('first')).toBe(true);
    });
  });

  // A new election would forget the builds the page already runs.
  it('still refuses a second init on a page that has an import map', async () => {
    await openPage(v17);
    const before = storedText();

    await expect(initOnThisPage({ other: urlOf('other', 18) })).rejects.toThrow(CONFLICT);

    expect(fetched()).toEqual([v17.shell, urlOf('other', 18)]);
    expect(maps).toHaveLength(1);
    expect(storedText()).toBe(before);
  });

  it('leaves the map of an init that finished while it started again', async () => {
    await visitWithLazyRemote();
    let other: Promise<unknown> | undefined;
    const fetchEntry = globalThis.fetch;
    // The second request for the shell is the retry, which waits for the other init.
    let requests = 0;
    globalThis.fetch = vi.fn(async (input: string) => {
      if (input === v18.shell && ++requests === 2) {
        other = initOnThisPage(v17, { storageNamespace: 'other' });
        await other;
      }
      return fetchEntry(input);
    }) as typeof fetch;
    const before = storedText();

    await expect(openPage(v18)).rejects.toThrow(CONFLICT);

    expect(other).toBeDefined();
    expect(maps).toHaveLength(1);
    expect(maps[0]!.imports!['@fw/core']).toBe('http://cdn/shell/v17/@fw/core.js');
    expect(storedText()).toBe(before);
  });

  it('does not start again when setting the import map fails', async () => {
    await openPage(v17);
    const setImportMapFn = vi.fn(() => {
      throw new Error('blocked');
    });

    await expect(openPage(v17, { setImportMapFn })).rejects.toThrow('blocked');

    expect(setImportMapFn).toHaveBeenCalledTimes(1);
  });

  it('opens one stream for a remote that both runs fetched', async () => {
    await visitWithLazyRemote();
    const eventSource = vi.fn(function () {
      return { close: vi.fn() };
    });
    vi.stubGlobal('EventSource', eventSource);

    const page = await openPage(v18, { sse: true });

    expect(fetched()).toEqual([v18.shell, v18.shell]);
    expect(eventSource).toHaveBeenCalledTimes(1);
    page.adapters.sse.closeAll();
    vi.unstubAllGlobals();
  });
});
