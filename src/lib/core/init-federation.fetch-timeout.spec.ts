import { initFederation } from './init-federation';
import type { ImportMap } from './1.domain';
import type { NFOptions } from './2.app/config/config.contract';
import { NFError } from './native-federation.error';

/**
 * A server that accepts the request and never answers must not keep `initFederation` pending, with default options:
 * the limit is on unless `fetchTimeoutMs` switches it off.
 */
describe('initFederation (a request that is never answered)', () => {
  const MANIFEST = 'http://host/manifest.json';
  const urlOf = (name: string) => `http://${name}/remoteEntry.json`;
  const timedOut = (url: string) => new NFError(`Fetch of '${url}' timed out after 30000 ms`);

  let hung: string[];
  let maps: ImportMap[];
  let namespaces = 0;
  const logger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };

  beforeEach(() => {
    vi.useFakeTimers();
    maps = [];
    globalThis.fetch = vi.fn((url: unknown, init?: RequestInit) => {
      if (hung.includes(String(url)))
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        );
      const name = new URL(String(url)).host;
      return Promise.resolve({
        ok: true,
        json: async () =>
          String(url) === MANIFEST
            ? { a: urlOf('a'), b: urlOf('b') }
            : { $version: 'v5', name, exposes: [{ key: './x', outFileName: 'x.js' }], shared: [] },
      } as Response);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const init = (options: NFOptions = {}) =>
    initFederation(MANIFEST, {
      storageNamespace: `fetch-timeout-${namespaces++}`,
      logger,
      logLevel: 'warn',
      setImportMapFn: async map => {
        maps.push(map);
        return map;
      },
      loadModuleFn: async () => ({}),
      ...options,
    });

  const after = async <T>(ms: number, promise: Promise<T>): Promise<T | 'pending'> => {
    const settled = Promise.race([
      promise,
      new Promise<'pending'>(r => setTimeout(r, ms, 'pending')),
    ]);
    settled.catch(() => {});
    await vi.advanceTimersByTimeAsync(ms);
    return settled;
  };

  it('skips a remote after 30 seconds and maps the healthy one', async () => {
    hung = [urlOf('a')];

    const result = init();

    expect(await after(29_999, result)).toBe('pending');
    expect(await after(2, result)).not.toBe('pending');
    expect(maps[0]!.imports).toEqual({ 'b/./x': 'http://b/x.js' });
    expect(logger.warn).toHaveBeenCalledWith(
      1,
      "Could not fetch remote 'a'. skipping init.",
      timedOut(urlOf('a'))
    );
  });

  it.each([
    ['every remote', [urlOf('a'), urlOf('b')], {}],
    ['the host entry', [urlOf('shell')], { hostRemoteEntry: urlOf('shell') }],
  ])('settles when %s hangs', async (_, urls, options) => {
    hung = urls;

    expect(await after(30_001, init(options))).not.toBe('pending');
  });

  it('rejects with strictRemoteEntry', async () => {
    hung = [urlOf('a')];

    await expect(
      after(30_001, init({ strict: { strictRemoteEntry: true } }))
    ).rejects.toMatchObject({
      message: "Could not fetch remote 'a'",
      cause: timedOut(urlOf('a')),
    });
  });

  it('rejects when the manifest hangs, with the timeout as cause', async () => {
    hung = [MANIFEST];

    await expect(after(30_001, init())).rejects.toMatchObject({
      message: 'Failed to fetch manifest',
      cause: timedOut(MANIFEST),
    });
  });

  it.each([
    ['the manifest', MANIFEST],
    ['a remote', urlOf('a')],
  ])('applies a limit of its own to %s', async (_, url) => {
    hung = [url];

    const result = init({ fetchTimeoutMs: 1_000, strict: { strictRemoteEntry: true } });

    await expect(after(1_001, result)).rejects.toMatchObject({
      cause: new NFError(`Fetch of '${url}' timed out after 1000 ms`),
    });
  });

  it('rejects initRemoteEntry when its remote hangs', async () => {
    hung = [];
    const { initRemoteEntry } = await init();
    hung = [urlOf('c')];

    await expect(after(30_001, initRemoteEntry(urlOf('c'), 'c'))).rejects.toMatchObject({
      cause: timedOut(urlOf('c')),
    });
  });

  it('keeps waiting with fetchTimeoutMs: 0', async () => {
    hung = [urlOf('a')];

    expect(await after(600_000, init({ fetchTimeoutMs: 0 }))).toBe('pending');
  });
});
