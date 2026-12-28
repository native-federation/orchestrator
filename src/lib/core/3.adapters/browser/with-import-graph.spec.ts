import type {
  ImportGraphSource,
  ImportMap,
  LoadImportGraph,
  NFImportGraph,
  RemoteEntry,
} from 'lib/core/1.domain';
import type { ConfigContract, NFOptions } from 'lib/core/2.app/config/config.contract';
import type { DrivingContract } from 'lib/core/2.app/driving-ports/driving.contract';
import { createInitFlow } from 'lib/core/2.app/flows/init.flow';
import { createInitRemoteEntryFlow } from 'lib/core/2.app/flows/init-remote-entry.flow';
import { localStorageEntry } from 'lib/core/4.config/storage/local.storage';
import { createConfigHandlers } from 'lib/core/5.di/config.factory';
import { createDriving } from 'lib/core/5.di/driving.factory';
import { INIT_FLOW_FACTORY } from 'lib/core/5.di/init.factory';

const dep = (name: string, o: object = {}) => ({
  packageName: name,
  version: '1.0.0',
  requiredVersion: '^1.0.0',
  singleton: true,
  strictVersion: false,
  entries: { [name]: `${name}.js` },
  ...o,
});
const remote = (name: string, url: string, shared: object[], o: object = {}) =>
  ({
    $version: 'v5',
    name,
    url,
    version: '3.2.1',
    exposes: [{ key: './x', outFileName: 'x.js' }],
    shared,
    importGraph: 'nf-graph.json',
    ...o,
  }) as unknown as RemoteEntry;

const EMPTY: NFImportGraph = { files: {}, remotes: {} };

type Factory = { config: ConfigContract; adapters: DrivingContract };

// A host that composes init itself, as the docs show, with the adapters `wrap` replaces.
const compose = (
  namespace: string,
  entries: RemoteEntry[],
  options: NFOptions = {},
  wrap = (factory: Factory) => factory
) => {
  const loader = vi.fn<LoadImportGraph>(() => Promise.resolve(EMPTY));
  const maps: ImportMap[] = [];
  const setMap = vi.fn((map: ImportMap) => (maps.push(map), Promise.resolve(map)));
  const { config, adapters } = createDriving(
    createConfigHandlers({
      storageNamespace: namespace,
      setImportMapFn: setMap,
      loadModuleFn: url => Promise.resolve({ url }),
      ...options,
      devtools: { loadImportGraphFn: loader, ...options.devtools },
    })
  );
  const provide = (url: string) => {
    const entry = entries.find(e => e.url === url);
    return entry ? Promise.resolve(structuredClone(entry)) : Promise.reject(new Error('404'));
  };
  const factory = INIT_FLOW_FACTORY(
    wrap({ config, adapters: { ...adapters, remoteEntryProvider: { provide } } })
  );
  const info = () => globalThis.__NF_ORCHESTRATOR__!.storage[namespace]!;
  return {
    init: createInitFlow(factory),
    load: createInitRemoteEntryFlow(factory),
    adapters: factory.adapters,
    info,
    loader,
    maps,
    setMap,
    source: async (from = info()): Promise<ImportGraphSource> => {
      await from.loadImportGraph!();
      return loader.mock.lastCall![0];
    },
  };
};
const manifest = (...entries: RemoteEntry[]) =>
  Object.fromEntries(entries.map(e => [e.name, e.url]));

const A = remote('a', 'http://a/remoteEntry.json', [dep('core')]);
const B = remote('b', 'http://b/remoteEntry.json', [
  dep('core'),
  dep('own', { singleton: false }),
  dep('named', { shareScope: 'team' }),
]);

const FUNCTIONS = ['loadImportGraph', 'importGraphState'];
const functionsOf = (info: object) => FUNCTIONS.filter(name => name in info);

let n = 0;
let ns = '';
beforeEach(() => {
  ns = `import-graph-${n++}`;
  localStorage.clear();
  delete globalThis.__NF_ORCHESTRATOR__;
});

describe('what the loader gets', () => {
  it('is the stored state and a resolver, also with a replaced remote entry provider', async () => {
    const page = compose(ns, [A, B]);
    await page.init(manifest(A));
    await page.load(B.url);
    const { remotes, scoped, shared, resolve } = await page.source();

    expect(remotes).toEqual({
      a: expect.objectContaining({
        scopeUrl: 'http://a/',
        remoteEntryUrl: 'http://a/remoteEntry.json',
        version: '3.2.1',
        importGraph: 'nf-graph.json',
      }),
      b: expect.objectContaining({ scopeUrl: 'http://b/' }),
    });
    expect(Object.keys(scoped['b']!)).toEqual(['own']);
    expect(Object.keys(shared.__GLOBAL__)).toEqual(['core']);
    expect(Object.keys(shared['team']!)).toEqual(['named']);

    expect(resolve('core', 'http://b/x.js')).toBe('http://a/core.js');
    expect(resolve('own', 'http://b/x.js')).toBe('http://b/own.js');
    expect(resolve('own', 'http://a/x.js')).toBe('own');
    expect(resolve('b/./x', 'http://a/x.js')).toBe('http://b/x.js');
  });

  it('comes from the repositories a host replaced', async () => {
    const page = compose(ns, [A], {}, ({ config, adapters }) => ({
      config,
      adapters: {
        ...adapters,
        remoteInfoRepo: {
          ...adapters.remoteInfoRepo,
          getAll: () => ({ mine: adapters.remoteInfoRepo.getAll()['a']! }),
        },
      },
    }));
    await page.init(manifest(A));

    expect(Object.keys((await page.source()).remotes)).toEqual(['mine']);
  });

  it('leaves what the browser port is asked unchanged', async () => {
    const preloadModules = vi.fn();
    const eager = remote('a', 'http://a/remoteEntry.json', [dep('core')], {
      chunks: { exposed: { exposes: { './x': ['chunk.js'] } } },
    });
    const page = compose(ns, [eager, B], { preloadModulesFn: preloadModules });
    const { loadRemoteModule } = await page.init(manifest(eager));
    await page.load(B.url);
    await loadRemoteModule('a', './x');

    // The init replaces the page's earlier map, a runtime load adds to it.
    expect(page.setMap.mock.calls.map(([, opts]: unknown[]) => opts)).toEqual([
      { override: true },
      {},
    ]);
    expect(preloadModules).toHaveBeenCalledWith(['http://a/chunk.js']);
  });

  it('keeps a browser port that is a class working', async () => {
    class Browser {
      #loaded = 0;
      setImportMapFn(map: ImportMap) {
        return Promise.resolve(map);
      }
      importModule() {
        return Promise.resolve(++this.#loaded);
      }
    }
    const page = compose(ns, [A], {}, ({ config, adapters }) => ({
      config,
      adapters: { ...adapters, browser: new Browser() },
    }));
    const { loadRemoteModule } = await page.init(manifest(A));

    await expect(loadRemoteModule('a', './x')).resolves.toBe(1);
    expect((await page.source()).resolve('core', 'http://a/x.js')).toBe('http://a/core.js');
  });

  it('works with a frozen browser port', async () => {
    const page = compose(ns, [A], {}, ({ config, adapters }) => ({
      config,
      adapters: { ...adapters, browser: Object.freeze({ ...adapters.browser }) },
    }));
    await page.init(manifest(A));

    expect(functionsOf(page.info())).toEqual(FUNCTIONS);
  });

  // The stored state names a's copy here, while the page runs b's own.
  it('resolves a runtime load in the strict scope as the page does', async () => {
    const strict = [dep('core', { shareScope: 'strict' })];
    const a = remote('a', A.url, strict);
    const b = remote('b', B.url, strict);
    const page = compose(ns, [a, b]);
    await page.init(manifest(a));
    await page.load(b.url);

    expect(page.maps.at(-1)!.scopes!['http://b/']!['core']).toBe('http://b/core.js');
    const { resolve } = await page.source();
    expect(resolve('core', 'http://b/x.js')).toBe('http://b/core.js');
    expect(resolve('core', 'http://a/x.js')).toBe('http://a/core.js');
  });

  it('is a copy: the loader cannot change the page', async () => {
    const page = compose(ns, [A, B]);
    await page.init(manifest(A));
    const read = () =>
      JSON.stringify([page.adapters.remoteInfoRepo.getAll(), page.info().get!('cache')]);
    const before = read();
    const { remotes, shared } = await page.source();
    remotes['a']!.exposes.length = 0;
    delete remotes['a'];
    shared.__GLOBAL__['core']!.versions.length = 0;

    expect(read()).toBe(before);
    expect(page.adapters.sharedExternalsRepo.tryGet('core').get()!.versions).toHaveLength(1);
  });

  it('is the page as the call started, however late the loader reads it', async () => {
    let read!: () => void;
    const lazy = new Promise<void>(resolve => (read = resolve));
    const seen = vi.fn();
    const page = compose(ns, [A, B], {
      devtools: {
        loadImportGraphFn: async source => {
          await lazy;
          seen(Object.keys(source.remotes), source.resolve('b/./x', 'http://a/x.js'));
          return EMPTY;
        },
      },
    });
    await page.init(manifest(A));
    const loading = page.info().loadImportGraph!();
    await page.load(B.url);
    read();
    await loading;

    expect(seen).toHaveBeenCalledWith(['a'], 'b/./x');
  });

  describe('relative urls and a route change', () => {
    const page = document.baseURI;
    afterEach(() => history.replaceState({}, '', page));
    const at = (path: string) => new URL(path, page).href;

    it('stay what they were when the map was handed over', async () => {
      const a = remote('a', './mfe/remoteEntry.json', [dep('core', { singleton: false })]);
      const b = remote('b', './mfe/remoteEntry.json?b', [dep('late', { singleton: false })]);
      const composed = compose(ns, [a, b]);
      history.replaceState({}, '', at('/shell/'));
      await composed.init(manifest(a));
      history.replaceState({}, '', at('/shell/orders/'));
      await composed.load(b.url);
      history.replaceState({}, '', at('/shell/orders/12/edit'));
      const { remotes, resolve } = await composed.source();

      expect(remotes['a']).toMatchObject({
        scopeUrl: at('/shell/mfe/'),
        remoteEntryUrl: at('/shell/mfe/remoteEntry.json'),
      });
      expect(remotes['b']).toMatchObject({
        scopeUrl: at('/shell/orders/mfe/'),
        remoteEntryUrl: at('/shell/orders/mfe/remoteEntry.json?b'),
      });
      expect(resolve('core', at('/shell/mfe/x.js'))).toBe(at('/shell/mfe/core.js'));
      expect(resolve('late', at('/shell/orders/mfe/x.js'))).toBe(at('/shell/orders/mfe/late.js'));
      expect(composed.adapters.remoteInfoRepo.getAll()['a']!.scopeUrl).toBe('./mfe/');
    });
  });
});

describe('when the functions are published', () => {
  it('from the first map on, beside get', async () => {
    const page = compose(ns, [A]);
    expect(functionsOf(page.info())).toEqual([]);
    page.setMap.mockImplementationOnce(map => {
      expect(functionsOf(page.info())).toEqual([]);
      return Promise.resolve(map);
    });
    const { get } = page.info();
    await page.init(manifest(A));

    expect(functionsOf(page.info())).toEqual(FUNCTIONS);
    expect(page.info().get).toBe(get);
    expect(Object.isFrozen(page.info())).toBe(true);
    expect(page.loader).not.toHaveBeenCalled();
  });

  it.each([
    ['devtools.enable is false', { devtools: { enable: false } }],
    ['devtools.exposeState is false', { devtools: { exposeState: false } }],
    ['exposeStorageGetter is false', { exposeStorageGetter: false }],
    ['no loader is passed', { devtools: { loadImportGraphFn: undefined } }],
  ])('never when %s, and the browser port stays the one given', async (_, options) => {
    let given: unknown;
    const page = compose(ns, [A], options, factory => {
      given = factory.adapters.browser;
      return factory;
    });
    await page.init(manifest(A));

    expect(functionsOf(globalThis.__NF_ORCHESTRATOR__?.storage[ns] ?? {})).toEqual([]);
    expect(page.adapters.browser).toBe(given);
  });

  it('keeps get when only the loader is missing', async () => {
    const page = compose(ns, [A], { devtools: { loadImportGraphFn: undefined } });
    await page.init(manifest(A));

    expect(page.info().get!('cache')).toMatchObject({ remotes: { a: {} } });
  });

  it('does not warn about a loader when devtools is off', () => {
    const logger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
    compose(ns, [], { logger, logLevel: 'debug', devtools: { enable: false } });

    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('not after an init whose setter throws', async () => {
    const page = compose(ns, [A]);
    page.setMap.mockImplementationOnce(() => {
      throw new Error('refused');
    });
    await expect(page.init(manifest(A))).rejects.toThrow('refused');

    expect(functionsOf(page.info())).toEqual([]);
  });

  it('not after an init that fails before its map', async () => {
    const page = compose(ns, [], { strict: { strictRemoteEntry: true } });
    await expect(page.init(manifest(A))).rejects.toThrow();

    expect(functionsOf(page.info())).toEqual([]);
  });

  it('forgets the map of a runtime load whose setter throws', async () => {
    const page = compose(ns, [A, B]);
    await page.init(manifest(A));
    page.setMap.mockImplementationOnce(() => {
      throw new Error('refused');
    });
    await expect(page.load(B.url)).rejects.toThrow('refused');
    const { remotes, resolve } = await page.source();

    expect(Object.keys(remotes)).toEqual(['a']);
    expect(resolve('own', 'http://b/x.js')).toBe('own');
  });

  it('counts a map whose setter rejects later', async () => {
    const page = compose(ns, [A]);
    // The commit leaves a late rejection unhandled on purpose, which would fail this run.
    const listeners = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    const unhandled = new Promise(resolve => process.once('unhandledRejection', resolve));
    page.setMap.mockImplementationOnce(() => Promise.reject(new Error('late')));
    await page.init(manifest(A));
    await expect(unhandled).resolves.toMatchObject({ message: 'late' });
    for (const listener of listeners) process.on('unhandledRejection', listener);

    expect((await page.source()).resolve('core', 'http://a/x.js')).toBe('http://a/core.js');
  });

  it('never breaks init when the page has no base url for a relative remote', async () => {
    const base = vi.spyOn(document, 'baseURI', 'get').mockReturnValue('about:blank');
    const page = compose(ns, [remote('a', './a/remoteEntry.json', [])]);
    await page.init({ a: './a/remoteEntry.json' });
    await expect(page.info().loadImportGraph!()).rejects.toThrow();

    expect(page.info().importGraphState!()).toMatchObject({ status: 'failed' });
    base.mockRestore();
  });
});

describe('two inits in one namespace', () => {
  it('the last one answers, without the runtime loads of the first', async () => {
    const first = compose(ns, [A, B]);
    await first.init(manifest(A));
    const second = compose(ns, [A]);
    await second.init(manifest(A));
    await first.load(B.url);

    expect(Object.keys((await second.source()).remotes)).toEqual(['a']);
    expect(first.loader).not.toHaveBeenCalled();
  });

  it('the last one answers, also when the first hands over its map later', async () => {
    const first = compose(ns, [A]);
    const second = compose(ns, [A]);
    await second.init(manifest(A));
    await first.init(manifest(A));
    await second.source();

    expect(first.loader).not.toHaveBeenCalled();
  });

  it('a second one that fails or has no loader removes the functions of the first', async () => {
    const first = compose(ns, [A]);
    await first.init(manifest(A));
    const failing = compose(ns, [], { strict: { strictRemoteEntry: true }, clearStorage: true });
    await expect(failing.init(manifest(A))).rejects.toThrow();
    expect(functionsOf(first.info())).toEqual([]);

    const again = compose(ns, [A]);
    await again.init(manifest(A));
    expect(functionsOf(again.info())).toEqual(FUNCTIONS);
    await compose(ns, [A], { devtools: { loadImportGraphFn: undefined } }).init(manifest(A));
    expect(functionsOf(again.info())).toEqual([]);
  });

  it("is not another tab's save", async () => {
    const storage = { storage: localStorageEntry };
    const page = compose(ns, [A], storage);
    await page.init(manifest(A));
    const own = page.info();
    const tab = compose(ns, [A, B], storage);
    await tab.init(manifest(A, B));

    expect(Object.keys((own.get!('cache') as ImportGraphSource).remotes)).toEqual(['a', 'b']);
    expect(Object.keys((await page.source(own)).remotes)).toEqual(['a']);
  });
});

describe('importGraphState', () => {
  const start = async (...answers: LoadImportGraph[]) => {
    const page = compose(ns, [A]);
    await page.init(manifest(A));
    for (const answer of answers) page.loader.mockImplementationOnce(answer);
    return { state: page.info().importGraphState!, call: page.info().loadImportGraph! };
  };
  const later = () => {
    let done!: (graph: NFImportGraph) => void;
    let fail!: (error: unknown) => void;
    const promise = new Promise<NFImportGraph>((yes, no) => ([done, fail] = [yes, no]));
    return { answer: () => promise, done, fail };
  };
  const graph = (remote: string): NFImportGraph => ({
    files: { [`http://${remote}/x.js`]: { remote } },
    remotes: {},
  });

  it('is undefined, then loading, then done', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(42);
    const load = later();
    const { state, call } = await start(load.answer);
    expect(state()).toBeUndefined();
    const result = call();
    expect(state()).toEqual({ status: 'loading', startedAt: 42 });
    vi.mocked(Date.now).mockReturnValue(50);
    load.done(graph('a'));

    await expect(result).resolves.toEqual(graph('a'));
    expect(state()).toEqual({ status: 'done', startedAt: 42, graph: graph('a') });
    vi.restoreAllMocks();
  });

  it('is a copy, of a graph that is one too', async () => {
    const { state, call } = await start(() => Promise.resolve(graph('a')));
    const result = await call();
    result.files = {};
    (state() as { graph: NFImportGraph }).graph.files = {};

    expect(state()).toMatchObject({ graph: graph('a') });
  });

  it('is of the call that started last, also within one millisecond', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(42);
    const [slow, fast] = [later(), later()];
    const { state, call } = await start(slow.answer, fast.answer);
    const first = call();
    const second = call();
    fast.done(graph('second'));
    await second;
    slow.done(graph('first'));
    await expect(first).resolves.toEqual(graph('first'));

    expect(state()).toMatchObject({ status: 'done', graph: graph('second') });
    vi.restoreAllMocks();
  });

  it('is not of an older call that ends first, in success or failure', async () => {
    const [ok, bad, last] = [later(), later(), later()];
    const { state, call } = await start(ok.answer, bad.answer, last.answer);
    const calls = [call(), call(), call()];
    ok.done(graph('a'));
    await calls[0];
    bad.fail(new Error('no'));
    await expect(calls[1]).rejects.toThrow('no');

    expect(state()).toMatchObject({ status: 'loading' });
  });

  const nasty = {
    get message(): never {
      throw new Error('getter');
    },
    toString: () => {
      throw new Error('toString');
    },
  };
  it.each<[string, LoadImportGraph, string | RegExp]>([
    [
      'throws at once',
      () => {
        throw new Error('boom');
      },
      'boom',
    ],
    [
      'rejects, such as a lazy import that fails',
      () => Promise.reject(new TypeError('no chunk')),
      'no chunk',
    ],
    ['rejects with an empty error', () => Promise.reject(new Error('')), /./],
    ['rejects with nothing', () => Promise.reject(undefined), /./],
    ['rejects with an empty string', () => Promise.reject(''), /./],
    ['rejects with what has no text', () => Promise.reject(nasty), /./],
    ['rejects with an object without a prototype', () => Promise.reject(Object.create(null)), /./],
    [
      'returns what cannot be cloned',
      () => Promise.resolve({ ...EMPTY, f: () => {} } as never),
      /./,
    ],
  ])('is failed when the loader %s', async (_, answer, error) => {
    const { state, call } = await start(answer);
    const outcome = await call().then(
      () => 'resolved',
      () => 'rejected'
    );

    expect(outcome).toBe('rejected');
    expect(state()).toEqual({
      status: 'failed',
      startedAt: expect.any(Number),
      error: typeof error === 'string' ? error : expect.stringMatching(error),
    });
  });

  it('rejects with the error of the loader', async () => {
    const error = new Error('boom');
    const { call } = await start(() => Promise.reject(error));

    await expect(call()).rejects.toBe(error);
  });
});
