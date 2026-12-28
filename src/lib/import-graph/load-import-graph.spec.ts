import type { ImportGraphSource, RemoteInfo } from 'lib/core/1.domain';
import { loadImportGraph } from './load-import-graph';

type Stub = {
  graph?: unknown;
  version?: unknown;
  exposes?: Record<string, string>;
  scoped?: Record<string, { tag: unknown; entries: Record<string, string> }>;
};

// Plain data and a made-up `resolve`: the loader never needs an import map or a DOM.
const sourceOf = (
  remotes: Record<string, Stub>,
  shared: Record<string, Record<string, object[]>> = {},
  folders: Record<string, string> = {}
): ImportGraphSource => {
  const folderOf = (name: string) => folders[name] ?? `http://${name}/`;
  return {
    remotes: Object.fromEntries(
      Object.entries(remotes).map(([name, { graph = 'nf-graph.json', version, exposes = {} }]) => [
        name,
        {
          scopeUrl: folderOf(name),
          remoteEntryUrl: `${folderOf(name)}remoteEntry.json`,
          ...(version === undefined ? {} : { version }),
          ...(graph === null ? {} : { importGraph: graph }),
          exposes: Object.entries(exposes).map(([moduleName, file]) => ({ moduleName, file })),
        } as RemoteInfo,
      ])
    ),
    scoped: Object.fromEntries(
      Object.entries(remotes).flatMap(([name, { scoped }]) => (scoped ? [[name, scoped]] : []))
    ),
    shared: Object.fromEntries(
      Object.entries(shared).map(([scope, externals]) => [
        scope,
        Object.fromEntries(
          Object.entries(externals).map(([name, versions]) => [name, { dirty: false, versions }])
        ),
      ])
    ),
    resolve: (name: string, from: string) =>
      name.startsWith('.') ? new URL(name, from).href : `<${name} from ${from}>`,
  } as unknown as ImportGraphSource;
};
const copy = (name: string, entries: Record<string, string>) => ({ name, entries });

const ok = (body: unknown) => () => Promise.resolve(Response.json(body));
const text = (body: string) => () => Promise.resolve(new Response(body));

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const serve = (answers: Record<string, () => Promise<Response>>) =>
  fetchMock.mockImplementation(url =>
    url in answers ? answers[url]!() : Promise.resolve(new Response('', { status: 404 }))
  );

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  serve({});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('rows from the stored state', () => {
  it('lists every stored entry and exposed file, also without a graph', async () => {
    const { files, remotes } = await loadImportGraph(
      sourceOf(
        {
          a: {
            graph: null,
            version: '1.2.3',
            exposes: { './x': 'x.js', './y': 'x.js' },
            scoped: { own: { tag: '1.0.0', entries: { own: 'own.js', 'own/sub': 'own_sub.js' } } },
          },
          b: { graph: null },
        },
        {
          __GLOBAL__: {
            core: [
              { tag: '2.0.0', remotes: [copy('a', { core: 'core.js' })] },
              { tag: '1.0.0', remotes: [copy('b', { core: 'core.js' })] },
            ],
          },
          team: { named: [{ tag: '3.0.0', remotes: [copy('b', { named: 'named.js' })] }] },
        }
      )
    );

    const entry = (specifier: string, packageName: string, version: string, folder: string) => ({
      specifier,
      packageName,
      version,
      resolvesTo: `<${specifier} from ${folder}>`,
    });
    expect(files).toEqual({
      'http://a/x.js': { remote: 'a', exposes: ['./x', './y'] },
      'http://a/own.js': { remote: 'a', entries: [entry('own', 'own', '1.0.0', 'http://a/')] },
      'http://a/own_sub.js': {
        remote: 'a',
        entries: [entry('own/sub', 'own', '1.0.0', 'http://a/')],
      },
      'http://a/core.js': { remote: 'a', entries: [entry('core', 'core', '2.0.0', 'http://a/')] },
      'http://b/core.js': { remote: 'b', entries: [entry('core', 'core', '1.0.0', 'http://b/')] },
      'http://b/named.js': {
        remote: 'b',
        entries: [entry('named', 'named', '3.0.0', 'http://b/')],
      },
    });
    expect(remotes).toEqual({
      a: { url: 'http://a/remoteEntry.json', version: '1.2.3', missing: { reason: 'no-graph' } },
      b: { url: 'http://b/remoteEntry.json', missing: { reason: 'no-graph' } },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lists a specifier once per package, and one file under two packages', async () => {
    const { files } = await loadImportGraph(
      sourceOf(
        { a: { graph: null } },
        {
          __GLOBAL__: {
            lib: [
              { tag: '1.0.0', remotes: [copy('a', { 'lib/a': 'lib_a.js' })] },
              { tag: '1.0.0', remotes: [copy('a', { 'lib/a': 'lib_a.js' })] },
            ],
            'lib/a': [{ tag: '1.1.0', remotes: [copy('a', { 'lib/a': 'lib_a.js' })] }],
          },
          team: { lib: [{ tag: '1.0.0', remotes: [copy('a', { 'lib/a': 'lib_a.js' })] }] },
        }
      )
    );

    expect(
      files['http://a/lib_a.js']!.entries!.map(e => [e.specifier, e.packageName, e.version])
    ).toEqual([
      ['lib/a', 'lib', '1.0.0'],
      ['lib/a', 'lib/a', '1.1.0'],
    ]);
  });

  it('gives a version as text', async () => {
    const { files, remotes } = await loadImportGraph(
      sourceOf({
        a: { graph: null, version: 7, scoped: { own: { tag: 1, entries: { own: 'own.js' } } } },
      })
    );

    expect(remotes['a']!.version).toBe('7');
    expect(files['http://a/own.js']!.entries![0]!.version).toBe('1');
  });

  it('ignores a stored package of a remote that is gone', async () => {
    const { files } = await loadImportGraph(
      sourceOf(
        { a: { graph: null } },
        { __GLOBAL__: { x: [{ tag: '1.0.0', remotes: [copy('gone', { x: 'x.js' })] }] } }
      )
    );

    expect(files).toEqual({});
  });
});

describe('rows from the graphs', () => {
  it('resolves what each file imports, and picks only the fields it knows', async () => {
    serve({
      'http://a/nf-graph.json': ok({
        extra: true,
        files: {
          'x.js': { static: ['./c.js', 'core'], dynamic: ['./lazy.js'], name: 'view', size: 3 },
          'c.js': {},
          'lazy.js': { static: ['core'] },
        },
      }),
    });
    const { files, remotes } = await loadImportGraph(
      sourceOf({ a: { exposes: { './x': 'x.js' } } })
    );

    expect(files).toEqual({
      'http://a/x.js': {
        remote: 'a',
        exposes: ['./x'],
        name: 'view',
        imports: {
          static: ['http://a/c.js', '<core from http://a/x.js>'],
          dynamic: ['http://a/lazy.js'],
        },
      },
      'http://a/c.js': { remote: 'a', imports: { static: [], dynamic: [] } },
      'http://a/lazy.js': {
        remote: 'a',
        imports: { static: ['<core from http://a/lazy.js>'], dynamic: [] },
      },
    });
    expect(remotes['a']).toEqual({ url: 'http://a/remoteEntry.json' });
  });

  it('asks the server for the newest graph', async () => {
    await loadImportGraph(sourceOf({ a: {} }));

    expect(fetchMock.mock.calls).toEqual([
      ['http://a/nf-graph.json', { cache: 'no-cache', signal: expect.any(AbortSignal) }],
    ]);
  });

  it.each([
    '../b/x.js',
    '..',
    '.',
    '%2e%2e',
    '.%2E',
    '.\t.',
    'b/x.js',
    '/b/x.js',
    'b\\x.js',
    'x.js?b',
    'x.js#b',
    '',
    ' ',
  ])('skips the file %j, which never reaches another remote', async key => {
    const files = { [key]: { name: 'mine' }, 'ok.js': {} };
    serve({
      'http://s/a/nf-graph.json': ok({ files }),
      'http://r/nf-graph.json': ok({ files }),
    });
    const graph = await loadImportGraph(
      sourceOf(
        { r: {}, a: {}, b: { graph: null, exposes: { './x': 'x.js' } }, root: { graph: null } },
        {},
        { a: 'http://s/a/', b: 'http://s/a/b/', root: 'http://s/' }
      )
    );

    expect(graph.files).toEqual({
      'http://r/ok.js': { remote: 'r', imports: { static: [], dynamic: [] } },
      'http://s/a/ok.js': { remote: 'a', imports: { static: [], dynamic: [] } },
      'http://s/a/b/x.js': { remote: 'b', exposes: ['./x'] },
    });
    expect(graph.remotes['a']).not.toHaveProperty('missing');
  });
});

describe('remotes without a graph', () => {
  it('says why, and never fails the others', async () => {
    const graph = (host: string) => `http://${host}/nf-graph.json`;
    serve({
      [graph('ok')]: ok({ files: { 'c.js': {} } }),
      [graph('html')]: text('<!doctype html>'),
      [graph('empty')]: text(''),
      [graph('none')]: ok({}),
      [graph('null')]: ok(null),
      [graph('list')]: ok({ files: [{}] }),
      [graph('string')]: ok({ files: 'abc' }),
      [graph('null-row')]: ok({ files: { 'c.js': {}, 'x.js': null } }),
      [graph('true-row')]: ok({ files: { 'c.js': {}, 'x.js': true } }),
      [graph('text-list')]: ok({ files: { 'x.js': { static: 'abc' } } }),
      [graph('null-list')]: ok({ files: { 'x.js': { dynamic: null } } }),
      [graph('down')]: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    const hosts = ['ok', 'html', 'empty', 'none', 'null', 'list', 'string'];
    const more = ['null-row', 'true-row', 'text-list', 'null-list', 'down', 'gone'];
    const { remotes, files } = await loadImportGraph(
      sourceOf({
        ...Object.fromEntries(
          [...hosts, ...more].map(host => [host, { exposes: { './x': 'x.js' } }])
        ),
        off: { graph: null },
        up: { graph: '../nf-graph.json' },
        dots: { graph: '%2e%2e' },
        url: { graph: 'http://b/nf-graph.json' },
        odd: { graph: { a: 1 } },
      })
    );

    const missing = Object.entries(remotes).map(([name, remote]) => [name, remote.missing]);
    expect(Object.fromEntries(missing)).toEqual({
      ok: undefined,
      html: { reason: 'invalid' },
      empty: { reason: 'invalid' },
      none: { reason: 'invalid' },
      null: { reason: 'invalid' },
      list: { reason: 'invalid' },
      string: { reason: 'invalid' },
      'null-row': { reason: 'invalid' },
      'true-row': { reason: 'invalid' },
      'text-list': { reason: 'invalid' },
      'null-list': { reason: 'invalid' },
      down: { reason: 'network' },
      gone: { reason: 'http', status: 404 },
      off: { reason: 'no-graph' },
      up: { reason: 'bad-name' },
      dots: { reason: 'bad-name' },
      url: { reason: 'bad-name' },
      odd: { reason: 'bad-name' },
    });
    // Unknown, not "imports nothing", and nothing of a graph that is only half right.
    expect(files['http://null-row/x.js']).toEqual({ remote: 'null-row', exposes: ['./x'] });
    expect(files).not.toHaveProperty(['http://null-row/c.js']);
  });

  it('gives the whole call one time limit, also for a body that stalls', async () => {
    const abort = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(abort.signal);
    const stall = () =>
      new Promise<never>((_, reject) =>
        abort.signal.addEventListener('abort', () => reject(abort.signal.reason))
      );
    serve({
      'http://ok/nf-graph.json': ok({ files: { 'x.js': {} } }),
      'http://body/nf-graph.json': () =>
        Promise.resolve({ ok: true, text: stall, json: stall } as unknown as Response),
      'http://slow/nf-graph.json': stall,
    });
    const pending = loadImportGraph(sourceOf({ ok: {}, body: {}, slow: {} }));
    setTimeout(() => abort.abort(new DOMException('late', 'TimeoutError')), 5);
    const { remotes, files } = await pending;

    expect(timeout.mock.calls).toEqual([[10_000]]);
    expect(remotes).toMatchObject({
      body: { missing: { reason: 'timeout' } },
      slow: { missing: { reason: 'timeout' } },
    });
    expect(remotes['ok']).not.toHaveProperty('missing');
    expect(files).toHaveProperty(['http://ok/x.js', 'imports']);
  });
});
