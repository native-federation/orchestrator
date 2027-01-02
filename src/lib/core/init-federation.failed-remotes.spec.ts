import { initFederation } from './init-federation';
import { sessionStorageEntry } from './4.config/storage';
import type { FederationManifest } from './1.domain';
import { NFError } from './native-federation.error';

/**
 * Without `strict.strictRemoteEntry` init skips a remote it can't load. `failedRemotes` tells the host which ones and
 * why, so it can load one later with `initRemoteEntry`.
 */
describe('initFederation (failedRemotes)', () => {
  const urlOf = (name: string) => `http://${name}/remoteEntry.json`;
  const notFound = (url: string) => new NFError(`Fetch of '${url}' returned 404 - Not Found`);

  let down: string[];
  let namespaces = 0;

  beforeEach(() => {
    sessionStorage.clear();
    down = [];
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (down.includes(url))
        return { ok: false, status: 404, statusText: 'Not Found' } as Response;
      const name = new URL(url).host;
      return {
        ok: true,
        json: async () => ({
          $version: 'v5',
          name,
          exposes: [{ key: './x', outFileName: 'x.js' }],
          shared: [],
        }),
      } as Response;
    });
  });

  const init = (manifest: FederationManifest, namespace = `failed-remotes-${namespaces++}`) =>
    initFederation(manifest, {
      storage: sessionStorageEntry,
      storageNamespace: namespace,
      setImportMapFn: async map => map,
      loadModuleFn: async url => url,
    });

  it('lists the remote that failed, and not the healthy one', async () => {
    down = [urlOf('a')];

    const { failedRemotes } = await init({ a: urlOf('a'), b: urlOf('b') });

    expect(failedRemotes).toEqual([{ name: 'a', url: urlOf('a'), error: notFound(urlOf('a')) }]);
  });

  it('is empty when every remote loads', async () => {
    const { failedRemotes } = await init({ a: urlOf('a'), b: urlOf('b') });

    expect(failedRemotes).toEqual([]);
  });

  it('lists a stored remote whose new url failed, and keeps loading its stored build', async () => {
    await init({ a: urlOf('a') }, 'moved');
    const moved = 'http://a/v2/remoteEntry.json';
    down = [moved];

    const nf = await init({ a: moved }, 'moved');

    expect(nf.failedRemotes).toEqual([{ name: 'a', url: moved, error: notFound(moved) }]);
    await expect(nf.loadRemoteModule('a', './x')).resolves.toBe('http://a/x.js');
  });

  it('tells with hasRemote which remotes are there, a later load included', async () => {
    down = [urlOf('a')];
    const { hasRemote, initRemoteEntry } = await init({ a: urlOf('a'), b: urlOf('b') });
    down = [];

    expect([hasRemote('a'), hasRemote('b'), hasRemote('c')]).toEqual([false, true, false]);
    await initRemoteEntry(urlOf('a'), 'a');
    expect(hasRemote('a')).toBe(true);
  });

  it('keeps describing init once the remote is loaded', async () => {
    down = [urlOf('a')];
    const nf = await init({ a: urlOf('a') });
    down = [];

    const after = await nf.initRemoteEntry(urlOf('a'), 'a');

    expect(after.failedRemotes.map(failed => failed.name)).toEqual(['a']);
    expect(after.hasRemote('a')).toBe(true);
  });
});
