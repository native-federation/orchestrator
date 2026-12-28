import type { ImportMap, NFImportGraph, RemoteEntry } from 'lib/core/1.domain';
import type { ConfigContract, NFOptions } from 'lib/core/2.app/config/config.contract';
import type { DrivingContract } from 'lib/core/2.app/driving-ports/driving.contract';
import type { ForProvidingImportGraphs } from 'lib/core/2.app/driving-ports/for-providing-import-graphs.port';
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

type Provide = ForProvidingImportGraphs['provide'];
// Every remote has one file, x.js, that imports `IMPORTS`.
const IMPORTS = ['core', 'own', 'late', 'b/./x'];
const answer: Provide = async urls =>
  Object.fromEntries(
    urls.map(url => [url, { text: JSON.stringify({ files: { 'x.js': { static: IMPORTS } } }) }])
  );

type Factory = { config: ConfigContract; adapters: DrivingContract };

// A host that composes init itself, as the docs show, with the adapters `wrap` replaces.
const compose = (
  namespace: string,
  entries: RemoteEntry[],
  options: NFOptions = {},
  wrap = (factory: Factory) => factory
) => {
  const provide = vi.fn<Provide>(answer);
  const maps: ImportMap[] = [];
  const setMap = vi.fn((map: ImportMap) => (maps.push(map), Promise.resolve(map)));
  const { config, adapters } = createDriving(
    createConfigHandlers({
      storageNamespace: namespace,
      setImportMapFn: setMap,
      loadModuleFn: url => Promise.resolve({ url }),
      ...options,
    })
  );
  const entryOf = (url: string) => {
    const entry = entries.find(e => e.url === url);
    return entry ? Promise.resolve(structuredClone(entry)) : Promise.reject(new Error('404'));
  };
  const factory = INIT_FLOW_FACTORY(
    wrap({
      config,
      adapters: {
        ...adapters,
        remoteEntryProvider: { provide: entryOf },
        importGraphProvider: adapters.importGraphProvider && {
          ...adapters.importGraphProvider,
          provide,
        },
      },
    })
  );
  const info = () => globalThis.__NF_ORCHESTRATOR__!.storage[namespace]!;
  return {
    init: createInitFlow(factory),
    load: createInitRemoteEntryFlow(factory),
    config: factory.config,
    adapters: factory.adapters,
    info,
    provide,
    maps,
    setMap,
    graph: (from = info()) => from.loadImportGraph!(),
  };
};
const importOf = ({ files }: NFImportGraph, specifier: string, fromUrl: string) =>
  files[fromUrl]!.imports!.static[IMPORTS.indexOf(specifier)];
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

describe('loadImportGraph', () => {
  it('joins the stored state, the graph files and the maps the page got', async () => {
    const page = compose(ns, [A, B]);
    await page.init(manifest(A));
    await page.load(B.url);
    const graph = await page.graph();

    expect(page.provide).toHaveBeenCalledWith(['http://a/nf-graph.json', 'http://b/nf-graph.json']);
    expect(graph.remotes).toEqual({
      a: { url: 'http://a/remoteEntry.json', version: '3.2.1' },
      b: { url: 'http://b/remoteEntry.json', version: '3.2.1' },
    });
    expect(Object.keys(graph.files)).toEqual(
      expect.arrayContaining(['http://b/own.js', 'http://b/named.js', 'http://b/core.js'])
    );
    expect(graph.files['http://b/core.js']!.entries![0]!.resolvesTo).toBe('http://a/core.js');
    expect(importOf(graph, 'core', 'http://b/x.js')).toBe('http://a/core.js');
    expect(importOf(graph, 'own', 'http://b/x.js')).toBe('http://b/own.js');
    expect(importOf(graph, 'own', 'http://a/x.js')).toBe('own');
    expect(importOf(graph, 'b/./x', 'http://a/x.js')).toBe('http://b/x.js');
  });

  it('reads the repositories a host replaced', async () => {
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

    expect(Object.keys((await page.graph()).remotes)).toEqual(['mine']);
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
    const graph = await page.graph();
    expect(importOf(graph, 'core', 'http://b/x.js')).toBe('http://b/core.js');
    expect(importOf(graph, 'core', 'http://a/x.js')).toBe('http://a/core.js');
  });

  it('is the page as the call started, and changes nothing on it', async () => {
    let read!: () => void;
    const slow = new Promise<void>(resolve => (read = resolve));
    const page = compose(ns, [remote('a', './a/remoteEntry.json', [dep('core')]), B]);
    await page.init({ a: './a/remoteEntry.json' });
    page.provide.mockImplementationOnce(urls => slow.then(() => answer(urls)));
    const loading = page.graph();
    await page.load(B.url);
    const before = JSON.stringify(page.adapters.remoteInfoRepo.getAll());
    read();
    const graph = await loading;

    expect(Object.keys(graph.remotes)).toEqual(['a']);
    expect(importOf(graph, 'b/./x', new URL('a/x.js', document.baseURI).href)).toBe('b/./x');
    expect(JSON.stringify(page.adapters.remoteInfoRepo.getAll())).toBe(before);
  });

  it('gives the rest when a remote was listed by a url without a path', async () => {
    const page = compose(ns, [A, remote('bad', 'http://bad.com', [dep('own')])]);
    await page.init({ a: A.url, bad: 'http://bad.com' });
    const graph = await page.graph();

    expect(graph.remotes['bad']).toMatchObject({ missing: { reason: 'invalid' } });
    expect(page.provide.mock.calls).toEqual([[['http://a/nf-graph.json']]]);
    expect(importOf(graph, 'core', 'http://a/x.js')).toBe('http://a/core.js');
  });

  // A host that makes a flow per factory: only the first factory sees the map of init.
  it('stays that of init when runtime loads have a factory of their own', async () => {
    const page = compose(ns, [A, B]);
    await page.init(manifest(A));
    const { loadImportGraph } = page.info();
    const load = createInitRemoteEntryFlow(
      INIT_FLOW_FACTORY({ config: page.config, adapters: page.adapters })
    );
    await load(B.url);

    expect(page.info().loadImportGraph).toBe(loadImportGraph);
    expect(importOf(await page.graph(), 'core', 'http://a/x.js')).toBe('http://a/core.js');
  });

  describe('relative urls and a route change', () => {
    const page = document.baseURI;
    afterEach(() => history.replaceState({}, '', page));
    const at = (path: string) => new URL(path, page).href;

    it('of two remotes at the root of the host lead to one graph, asked for once', async () => {
      const c = remote('c', 'remoteEntry.json', [dep('core')]);
      const d = remote('d', 'remoteEntry.json?d', []);
      const composed = compose(ns, [c, d]);
      history.replaceState({}, '', at('/shell/'));
      await composed.init(manifest(c, d));
      const graph = await composed.graph();

      expect(composed.provide.mock.calls).toEqual([[[at('/nf-graph.json')]]]);
      expect(importOf(graph, 'core', at('/x.js'))).toBe(at('/core.js'));
    });

    it('stay what they were when the map was handed over', async () => {
      const a = remote('a', './mfe/remoteEntry.json', [dep('core', { singleton: false })]);
      const b = remote('b', './mfe/remoteEntry.json?b', [dep('late', { singleton: false })]);
      const composed = compose(ns, [a, b]);
      history.replaceState({}, '', at('/shell/'));
      await composed.init(manifest(a));
      history.replaceState({}, '', at('/shell/orders/'));
      await composed.load(b.url);
      history.replaceState({}, '', at('/shell/orders/12/edit'));
      const graph = await composed.graph();

      expect(graph.remotes).toMatchObject({
        a: { url: at('/shell/mfe/remoteEntry.json') },
        b: { url: at('/shell/orders/mfe/remoteEntry.json?b') },
      });
      expect(importOf(graph, 'core', at('/shell/mfe/x.js'))).toBe(at('/shell/mfe/core.js'));
      expect(importOf(graph, 'late', at('/shell/orders/mfe/x.js'))).toBe(
        at('/shell/orders/mfe/late.js')
      );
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
    expect(page.provide).not.toHaveBeenCalled();
  });

  it.each([
    ['devtools.enable is false', { devtools: { enable: false } }],
    ['devtools.exposeState is false', { devtools: { exposeState: false } }],
    ['devtools.importGraph is false', { devtools: { importGraph: false } }],
    ['exposeStorageGetter is false', { exposeStorageGetter: false }],
  ])('never when %s', async (_, options) => {
    const page = compose(ns, [A], options);
    await page.init(manifest(A));

    expect(functionsOf(globalThis.__NF_ORCHESTRATOR__?.storage[ns] ?? {})).toEqual([]);
  });

  it('never without a provider, as on Node.js, which keeps get', async () => {
    const page = compose(ns, [A], {}, ({ config, adapters }) => ({
      config,
      adapters: { ...adapters, importGraphProvider: undefined },
    }));
    await page.init(manifest(A));

    expect(functionsOf(page.info())).toEqual([]);
    expect(page.info().get!('cache')).toMatchObject({ remotes: { a: {} } });
  });

  it('never when devtools.importGraph is false, also with a provider of the host', async () => {
    const page = compose(ns, [A], { devtools: { importGraph: false } }, ({ config, adapters }) => ({
      config,
      adapters: {
        ...adapters,
        importGraphProvider: { baseUrl: () => 'http://host/', provide: answer },
      },
    }));
    await page.init(manifest(A));

    expect(functionsOf(page.info())).toEqual([]);
  });

  it('leaves what the browser port is asked unchanged', async () => {
    const page = compose(ns, [A, B]);
    await page.init(manifest(A));
    await page.load(B.url);

    expect(page.setMap.mock.calls.map((call: unknown[]) => call[1])).toEqual([
      { override: true },
      {},
    ]);
  });

  it('never breaks init or a runtime load when the provider of the host throws', async () => {
    const page = compose(ns, [A, B], {}, ({ config, adapters }) => ({
      config,
      adapters: {
        ...adapters,
        importGraphProvider: {
          baseUrl: () => {
            throw new Error('base');
          },
          provide: answer,
        },
      },
    }));
    await page.init(manifest(A));
    await page.load(B.url);

    expect(importOf(await page.graph(), 'core', 'http://a/x.js')).toBe('http://a/core.js');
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
    const graph = await page.graph();

    expect(Object.keys(graph.remotes)).toEqual(['a']);
    expect(importOf(graph, 'b/./x', 'http://a/x.js')).toBe('b/./x');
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

    expect(importOf(await page.graph(), 'core', 'http://a/x.js')).toBe('http://a/core.js');
  });

  it('never breaks init when the page has no base url for a relative remote', async () => {
    const base = vi.spyOn(document, 'baseURI', 'get').mockReturnValue('about:blank');
    const page = compose(ns, [remote('a', './a/remoteEntry.json', [])]);
    await page.init({ a: './a/remoteEntry.json' });

    expect((await page.graph()).remotes).toEqual({
      a: { url: './a/remoteEntry.json', version: '3.2.1', missing: { reason: 'invalid' } },
    });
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

    expect(Object.keys((await second.graph()).remotes)).toEqual(['a']);
    expect(first.provide).not.toHaveBeenCalled();
  });

  it('the last one answers, also when both use one config', async () => {
    const { config, adapters } = createDriving(
      createConfigHandlers({
        storageNamespace: ns,
        setImportMapFn: map => Promise.resolve(map),
        loadModuleFn: url => Promise.resolve({ url }),
      })
    );
    const init = (entry: RemoteEntry) =>
      createInitFlow(
        INIT_FLOW_FACTORY({
          config,
          adapters: {
            ...adapters,
            remoteEntryProvider: { provide: () => Promise.resolve(structuredClone(entry)) },
            importGraphProvider: { baseUrl: () => 'http://host/', provide: answer },
          },
        })
      )(manifest(entry));
    await init(A);
    const first = globalThis.__NF_ORCHESTRATOR__!.storage[ns]!.loadImportGraph;
    await init(B);

    expect(globalThis.__NF_ORCHESTRATOR__!.storage[ns]!.loadImportGraph).not.toBe(first);
  });

  it('the last one answers, also when the first hands over its map later', async () => {
    const first = compose(ns, [A]);
    const second = compose(ns, [A]);
    await second.init(manifest(A));
    await first.init(manifest(A));
    await second.graph();

    expect(first.provide).not.toHaveBeenCalled();
  });

  it('a second one that fails or hides its state removes the functions of the first', async () => {
    const first = compose(ns, [A]);
    await first.init(manifest(A));
    const failing = compose(ns, [], { strict: { strictRemoteEntry: true }, clearStorage: true });
    await expect(failing.init(manifest(A))).rejects.toThrow();
    expect(functionsOf(first.info())).toEqual([]);

    const again = compose(ns, [A]);
    await again.init(manifest(A));
    expect(functionsOf(again.info())).toEqual(FUNCTIONS);
    await compose(ns, [A], { devtools: { exposeState: false } }).init(manifest(A));
    expect(functionsOf(again.info())).toEqual([]);
  });

  it("is not another tab's save", async () => {
    const storage = { storage: localStorageEntry };
    const page = compose(ns, [A], storage);
    await page.init(manifest(A));
    const own = page.info();
    const tab = compose(ns, [A, B], storage);
    await tab.init(manifest(A, B));

    expect(Object.keys((own.get!('cache') as { remotes: object }).remotes)).toEqual(['a', 'b']);
    expect(Object.keys((await page.graph(own)).remotes)).toEqual(['a']);
  });
});

describe('importGraphState', () => {
  const start = async (...answers: Provide[]) => {
    const page = compose(ns, [A]);
    await page.init(manifest(A));
    for (const one of answers) page.provide.mockImplementationOnce(one);
    return { state: page.info().importGraphState!, call: page.info().loadImportGraph! };
  };
  const later = () => {
    let done!: () => void;
    const ready = new Promise<void>(resolve => (done = resolve));
    const provide: Provide = urls => ready.then(() => answer(urls));
    return { provide, done };
  };
  const failing: Provide = () => Promise.reject(new Error('no'));

  it('is undefined, then loading, then done, always as a copy', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(42);
    const slow = later();
    const { state, call } = await start(slow.provide);
    expect(state()).toBeUndefined();
    const result = call();
    expect(state()).toEqual({ status: 'loading', startedAt: 42 });
    now.mockReturnValue(50);
    slow.done();
    const graph = await result;
    const copy = structuredClone(graph);
    graph.files = {};
    (state() as { graph: NFImportGraph }).graph.files = {};

    expect(state()).toEqual({ status: 'done', startedAt: 42, graph: copy });
    now.mockRestore();
  });

  it('is of the call that started last, whichever ends first', async () => {
    const [slow, last] = [later(), later()];
    const { state, call } = await start(slow.provide, failing, last.provide);
    const [first, second, third] = [call(), call(), call()];
    await expect(second).rejects.toThrow('no');
    expect(state()).toMatchObject({ status: 'loading' });
    last.done();
    await third;
    slow.done();
    await first;

    expect(state()).toMatchObject({ status: 'done' });
  });

  it('is failed with the error the call rejects with', async () => {
    const { state, call } = await start(failing);
    await expect(call()).rejects.toThrow('no');

    expect(state()).toEqual({
      status: 'failed',
      startedAt: expect.any(Number),
      error: 'Error: no',
    });
  });
});
