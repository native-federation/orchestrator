/**
 * @vitest-environment node
 */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ImportMap } from 'lib/core/1.domain';
import type { TransformRemoteEntry } from 'lib/core/2.app/config/mode.contract';

// Stub the Node loader client so initNodeFederation never touches module.register.
const mockNodeLoader = vi.hoisted(() => ({
  setMap: vi.fn<(map: ImportMap) => Promise<void>>(),
  ready: vi.fn<() => Promise<void>>(),
  setHostInstances: vi.fn<(keys: Record<string, string[]>) => Promise<void>>(),
}));

vi.mock('lib/node/adapters/node-loader.client', () => ({
  getNodeLoaderClient: () => mockNodeLoader,
}));

import { initNodeFederation } from './init-federation.node';
import { newPage } from 'lib/testing/new-page';
import { onGlobalThis, readStored } from 'lib/testing/stored-state';
import { noPreload } from 'lib/core/4.config/import-map/no-preload';

const writeJson = async (path: string, payload: unknown): Promise<void> => {
  await writeFile(path, JSON.stringify(payload), 'utf-8');
};

describe('initNodeFederation', () => {
  let dir: string;
  let manifestPath: string;
  let hostEntryPath: string;
  let remoteEntryPath: string;

  beforeEach(async () => {
    mockNodeLoader.setMap.mockResolvedValue(undefined);
    mockNodeLoader.ready.mockResolvedValue(undefined);

    dir = await mkdtemp(join(tmpdir(), 'nf-init-'));
    await mkdir(join(dir, 'remote-a'));

    manifestPath = join(dir, 'federation.manifest.json');
    hostEntryPath = join(dir, 'host', 'remoteEntry.json');
    remoteEntryPath = join(dir, 'remote-a', 'remoteEntry.json');

    await mkdir(join(dir, 'host'));
    await writeJson(hostEntryPath, {
      $version: 'v5',
      name: '__NF-HOST__',
      exposes: [],
      shared: [],
      shared_externals: [],
    });
    await writeJson(remoteEntryPath, {
      $version: 'v5',
      name: 'team/remote-a',
      exposes: [{ key: './Hello', outFileName: 'hello.mjs' }],
      shared: [],
      shared_externals: [],
    });
    await writeJson(manifestPath, {
      'team/remote-a': pathToFileURL(remoteEntryPath).href,
    });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('returns a result with loadRemoteModule after consuming an on-disk manifest', async () => {
    const loadModuleFn = vi.fn().mockResolvedValue({ greet: () => 'hi' });

    const result = await initNodeFederation(pathToFileURL(manifestPath).href, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      loadModuleFn,
    });

    expect(typeof result.loadRemoteModule).toBe('function');
    expect(typeof result.initRemoteEntry).toBe('function');
  });

  // Runs without a DOM: the browser preset would fail on `document` at every load.
  it('preloads nothing, posts the bare chunks to the loader, and loads a module that lists chunks', async () => {
    await writeJson(remoteEntryPath, {
      $version: 'v5',
      name: 'team/remote-a',
      exposes: [{ key: './Hello', outFileName: 'hello.mjs' }],
      shared: [],
      chunks: { exposed: { exposes: { './Hello': ['chunk-A.mjs'] } } },
      chunkImports: { '@node-chunk/a': 'chunk-A.mjs' },
    });
    const logger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const result = await initNodeFederation(pathToFileURL(manifestPath).href, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      loadModuleFn: vi.fn().mockResolvedValue({ hello: true }),
      logger,
      logLevel: 'debug',
    });

    expect(mockNodeLoader.setMap.mock.calls[0]![0].scopes).toEqual({
      [pathToFileURL(join(dir, 'remote-a/')).href]: {
        '@node-chunk/a': pathToFileURL(join(dir, 'remote-a', 'chunk-A.mjs')).href,
      },
    });
    expect(typeof document).toBe('undefined');
    expect(result.config.preloadModulesFn).toBe(noPreload);
    await expect(result.loadRemoteModule('team/remote-a', './Hello')).resolves.toEqual({
      hello: true,
    });
    expect(logger.debug).not.toHaveBeenCalledWith(
      expect.anything(),
      'Ignored a failing preload hint.',
      expect.anything()
    );
  });

  it('posts the generated import map to the Node loader client', async () => {
    await initNodeFederation(pathToFileURL(manifestPath).href, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      loadModuleFn: vi.fn(),
    });

    expect(mockNodeLoader.setMap).toHaveBeenCalledTimes(1);
    const sentMap = mockNodeLoader.setMap.mock.calls[0]![0];
    expect(sentMap.imports).toEqual(
      expect.objectContaining({
        'team/remote-a/./Hello': expect.stringMatching(/remote-a\/hello\.mjs$/),
      })
    );
  });

  it('awaits nodeLoader.ready() before returning', async () => {
    let resolveReady: () => void = () => undefined;
    mockNodeLoader.ready.mockReturnValue(new Promise<void>(r => (resolveReady = r)));

    let resolved = false;
    const pending = initNodeFederation(pathToFileURL(manifestPath).href, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      loadModuleFn: vi.fn(),
    }).then(r => {
      resolved = true;
      return r;
    });

    // Let microtasks flush — nodeLoader.ready is pending, init must not resolve.
    await new Promise(r => setTimeout(r, 10));
    expect(resolved).toBe(false);

    resolveReady();
    await pending;
    expect(resolved).toBe(true);
  });

  it('wires preloadRemoteModule to a preloadModulesFn the host supplies', async () => {
    const preloadModulesFn = vi.fn();
    const result = await initNodeFederation(pathToFileURL(manifestPath).href, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      loadModuleFn: vi.fn(),
      preloadModulesFn,
    });

    result.preloadRemoteModule('team/remote-a', './Hello');

    expect(preloadModulesFn).toHaveBeenCalledWith([expect.stringMatching(/remote-a\/hello\.mjs$/)]);
  });

  it('makes preloadRemoteModule a no-op by default', async () => {
    const result = await initNodeFederation(pathToFileURL(manifestPath).href, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      loadModuleFn: vi.fn(),
    });

    expect(() => result.preloadRemoteModule('team/remote-a', './Hello')).not.toThrow();
  });

  it('loadRemoteModule delegates to the configured loadModuleFn with the resolved URL', async () => {
    const loadModuleFn = vi.fn().mockResolvedValue({ greet: () => 'hi' });

    const { loadRemoteModule } = await initNodeFederation(pathToFileURL(manifestPath).href, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      loadModuleFn,
    });

    const module = await loadRemoteModule('team/remote-a', './Hello');

    expect(loadModuleFn).toHaveBeenCalledWith(expect.stringMatching(/remote-a\/hello\.mjs$/));
    expect(module).toEqual({ greet: expect.any(Function) });
  });

  it('rejects when the manifest cannot be read', async () => {
    await expect(
      initNodeFederation('file:///definitely/does/not/exist.json', {
        hostRemoteEntry: pathToFileURL(hostEntryPath).href,
        loadModuleFn: vi.fn(),
      })
    ).rejects.toThrow();
  });

  it('accepts an inline manifest object (no fs read)', async () => {
    await initNodeFederation(
      { 'team/remote-a': pathToFileURL(remoteEntryPath).href },
      {
        hostRemoteEntry: pathToFileURL(hostEntryPath).href,
        loadModuleFn: vi.fn(),
      }
    );

    expect(mockNodeLoader.setMap).toHaveBeenCalled();
  });
  it('inits from remote entries read from disk and serves the host its own copy', async () => {
    const record = (file: string) => ({
      packageName: '@fw/core',
      entries: { '@fw/core': file },
      singleton: true,
      strictVersion: false,
      requiredVersion: '^17.0.0',
      version: '17.0.0',
    });
    await writeJson(hostEntryPath, {
      $version: 'v5',
      name: '__NF-HOST__',
      exposes: [],
      shared: [record('_fw_core.host.js')],
    });
    await writeJson(remoteEntryPath, {
      $version: 'v5',
      name: 'team/remote-a',
      exposes: [{ key: './Hello', outFileName: 'hello.mjs' }],
      shared: [record('_fw_core.remote.js')],
    });

    await initNodeFederation(manifestPath, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      loadModuleFn: vi.fn(),
    });

    const map = mockNodeLoader.setMap.mock.calls.at(-1)![0];
    expect(map.imports['@fw/core']).toMatch(/\/host\/_fw_core\.host\.js$/);
  });

  // hostInstances reads the host entry through the provider, so it sees the converter's v5 output, not the old
  // entry on disk. The converter here is a test-local stub, not the v4 converter.
  it('resolves host instances from a converted host entry', async () => {
    const legacyHost = { name: '__NF-HOST__', exposes: [], shared: [] };
    await writeJson(hostEntryPath, legacyHost);
    const convertLegacyRemoteEntryFn = vi.fn(() => ({
      $version: 'v5' as const,
      name: '__NF-HOST__',
      exposes: [],
      shared: [
        {
          packageName: 'rxjs',
          entries: { rxjs: 'rxjs.js' },
          singleton: true,
          strictVersion: false,
          requiredVersion: '^7.0.0',
          version: '7.8.0',
        },
      ],
    }));
    const load = vi.fn(async (s: string) => ({ loaded: s }));
    mockNodeLoader.setHostInstances.mockResolvedValue(undefined);

    await initNodeFederation(manifestPath, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      hostInstances: { load },
      loadModuleFn: vi.fn(),
      convertLegacyRemoteEntryFn,
    });

    expect(convertLegacyRemoteEntryFn).toHaveBeenCalledWith(legacyHost);
    expect(load.mock.calls.map(([s]) => s)).toEqual(['rxjs']);
    expect(mockNodeLoader.setHostInstances).toHaveBeenCalledWith({ rxjs: ['loaded'] });
  });

  it('fetches the host entry for hostInstances with the same cacheTag as init', async () => {
    const fetched: string[] = [];
    const hostUrl = 'http://host.test/remoteEntry.json';
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url);
      return new Response(JSON.stringify({ $version: 'v5', name: 'h', exposes: [], shared: [] }));
    });

    await initNodeFederation(
      {},
      {
        hostRemoteEntry: { url: hostUrl, cacheTag: 'host-tag' },
        hostInstances: { load: vi.fn() },
        profile: { cacheTag: 'profile-tag' },
        loadModuleFn: vi.fn(),
      }
    ).finally(() => vi.unstubAllGlobals());

    expect(fetched).toEqual([`${hostUrl}?cacheTag=host-tag`, `${hostUrl}?cacheTag=host-tag`]);
  });

  // The manifest and the host entry are each read through their own provider, and both need the option.
  it.each([
    ['the manifest', 'http://host.test/manifest.json', 'Failed to fetch manifest'],
    [
      'the host entry for hostInstances',
      {},
      "Fetch of 'http://host.test/remoteEntry.json' timed out after 5 ms",
    ],
  ])('rejects when %s is never answered', async (_, manifest, message) => {
    vi.stubGlobal('fetch', () => new Promise(() => {}));

    const error = await initNodeFederation(manifest, {
      ...(typeof manifest === 'string'
        ? {}
        : {
            hostRemoteEntry: 'http://host.test/remoteEntry.json',
            hostInstances: { load: vi.fn() },
          }),
      loadModuleFn: vi.fn(),
      fetchTimeoutMs: 5,
    })
      .catch((e: unknown) => e)
      .finally(() => vi.unstubAllGlobals());

    expect((error as Error).message).toBe(message);
  });

  // The host entry read for hostInstances has no catch and must use the same (transformed) provider as init:
  // a transform that only mutates then rejects init with the decorator's error, not a TypeError on `undefined.shared`.
  it('rejects when devtools.transformRemoteEntryFn returns nothing for the hostInstances read', async () => {
    const error = await initNodeFederation(manifestPath, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      hostInstances: { load: vi.fn() },
      loadModuleFn: vi.fn(),
      devtools: { transformRemoteEntryFn: (() => undefined) as never },
    }).catch((e: unknown) => e);

    // Match a substring: the message also carries the host entry's absolute file URL.
    expect((error as Error).message).toContain('must return the entry');
  });

  // #131: devtools.enable: false switches off the descriptor and the transform on node too.
  it('publishes no descriptor and skips the transform with devtools.enable: false', async () => {
    delete globalThis.__NF_ORCHESTRATOR__;
    const transform = vi.fn<TransformRemoteEntry>(entry => entry);

    await initNodeFederation(manifestPath, {
      hostRemoteEntry: pathToFileURL(hostEntryPath).href,
      hostInstances: { load: vi.fn() },
      loadModuleFn: vi.fn(),
      devtools: { enable: false, transformRemoteEntryFn: transform },
    });

    expect(transform).not.toHaveBeenCalled();
    expect(globalThis.__NF_ORCHESTRATOR__).toBeUndefined();
  });

  it('publishes the state, but no import graph', async () => {
    delete globalThis.__NF_ORCHESTRATOR__;

    await initNodeFederation(manifestPath, { loadModuleFn: vi.fn() });

    const [info] = Object.values(globalThis.__NF_ORCHESTRATOR__!.storage);
    expect(info!.get).toEqual(expect.any(Function));
    expect(info).not.toHaveProperty('loadImportGraph');
    expect(info).not.toHaveProperty('importGraphState');
  });

  // globalThis storage and the mark both live as long as the process, so a retry needs a storage that outlives it;
  // newPage() stands for the restart.
  it('starts again without a stored cache that makes init fail, unless the process has an import map', async () => {
    const storageNamespace = 'node-cold-retry';
    const options = { storageNamespace, loadModuleFn: vi.fn() };
    const storage = onGlobalThis(storageNamespace);
    newPage();
    await initNodeFederation(manifestPath, options);
    const healthy = readStored(storage);
    storage.set('cache', { ...healthy, remotes: { ...healthy.remotes, damaged: null } });
    mockNodeLoader.setMap.mockClear();

    await expect(initNodeFederation(manifestPath, options)).rejects.toThrow(TypeError);
    expect(mockNodeLoader.setMap).not.toHaveBeenCalled();

    newPage();
    await initNodeFederation(manifestPath, options);

    expect(mockNodeLoader.setMap).toHaveBeenCalledTimes(1);
    expect(readStored(storage)).toEqual(healthy);
  });
});
