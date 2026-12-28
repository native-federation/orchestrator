import type { RemoteInfo } from '../remote/remote-info.contract';
import { buildImportGraph, graphUrlOf, type StoredPage } from './build-import-graph';
import type { FetchedGraph } from './import-graph.contract';

type Stub = {
  graph?: unknown;
  version?: unknown;
  exposes?: Record<string, string>;
  scoped?: Record<string, { tag: unknown; entries: Record<string, string> }>;
};

const pageOf = (
  remotes: Record<string, Stub>,
  shared: Record<string, Record<string, object[]>> = {},
  folders: Record<string, string> = {}
): StoredPage => {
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
  } as unknown as StoredPage;
};
const copy = (name: string, entries: Record<string, string>) => ({ name, entries });

const resolve = (name: string, from: string) =>
  name.startsWith('.') ? new URL(name, from).href : `<${name} from ${from}>`;
const build = (page: StoredPage, graphs: Record<string, FetchedGraph> = {}) =>
  buildImportGraph(page, resolve, graphs);
const ok = (graph: unknown) => ({ text: JSON.stringify(graph) });

describe('rows from the stored state', () => {
  it('lists every stored entry and exposed file, also without a graph', () => {
    const { files, remotes } = build(
      pageOf(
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
  });

  it('lists a specifier once per package, and one file under two packages', () => {
    const { files } = build(
      pageOf(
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

  it('gives a version as text', () => {
    const { files, remotes } = build(
      pageOf({
        a: { graph: null, version: 7, scoped: { own: { tag: 1, entries: { own: 'own.js' } } } },
      })
    );

    expect(remotes['a']!.version).toBe('7');
    expect(files['http://a/own.js']!.entries![0]!.version).toBe('1');
  });

  // An entry is the remote's own text, and init never reads the file of a copy it doesn't use.
  it('skips a file or version that is no text, and keeps the rest', () => {
    const bad = { x: null, y: 7, z: 'z.js' } as unknown as Record<string, string>;
    const { files, remotes } = build(
      pageOf(
        { a: { graph: null, version: { toString: 1 }, exposes: bad } },
        { __GLOBAL__: { x: [{ tag: '1.0.0', remotes: [copy('a', bad)] }] } }
      )
    );

    expect(remotes['a']).toEqual({
      url: 'http://a/remoteEntry.json',
      missing: { reason: 'no-graph' },
    });
    expect(Object.keys(files)).toEqual(['http://a/z.js']);
    expect(files['http://a/z.js']).toMatchObject({ exposes: ['z'], entries: [{ specifier: 'z' }] });
  });

  it('ignores a stored package of a remote that is gone', () => {
    const { files } = build(
      pageOf(
        { a: { graph: null } },
        { __GLOBAL__: { x: [{ tag: '1.0.0', remotes: [copy('gone', { x: 'x.js' })] }] } }
      )
    );

    expect(files).toEqual({});
  });
});

describe('rows from the graphs', () => {
  it('resolves what each file imports, and picks only the fields it knows', () => {
    const graphs = {
      'http://a/nf-graph.json': ok({
        extra: true,
        files: {
          'x.js': { static: ['./c.js', 'core'], dynamic: ['./lazy.js'], name: 'view', size: 3 },
          'c.js': {},
          'lazy.js': { static: ['core'] },
        },
      }),
    };
    const { files, remotes } = build(pageOf({ a: { exposes: { './x': 'x.js' } } }), graphs);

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
  ])('skips the file %j, which never reaches another remote', key => {
    const files = { [key]: { name: 'mine' }, 'ok.js': {} };
    const graphs = {
      'http://s/a/nf-graph.json': ok({ files }),
      'http://r/nf-graph.json': ok({ files }),
    };
    const graph = build(
      pageOf(
        { r: {}, a: {}, b: { graph: null, exposes: { './x': 'x.js' } }, root: { graph: null } },
        {},
        { a: 'http://s/a/', b: 'http://s/a/b/', root: 'http://s/' }
      ),
      graphs
    );

    expect(graph.files).toEqual({
      'http://r/ok.js': { remote: 'r', imports: { static: [], dynamic: [] } },
      'http://s/a/ok.js': { remote: 'a', imports: { static: [], dynamic: [] } },
      'http://s/a/b/x.js': { remote: 'b', exposes: ['./x'] },
    });
    expect(graph.remotes['a']).not.toHaveProperty('missing');
  });
});

describe('bundles', () => {
  const FILES = { 'x.js': {}, 'c.js': {} };
  const bundlesOf = (graph: object) => {
    const graphs = { 'http://a/nf-graph.json': ok({ files: FILES, ...graph }) };
    const { files, remotes } = build(pageOf({ a: {} }), graphs);
    // Whatever `bundles` holds, the files are there.
    expect(Object.keys(files)).toEqual(['http://a/x.js', 'http://a/c.js']);
    expect(remotes['a']).not.toHaveProperty('missing');
    return remotes['a']!;
  };

  it('says what was built together, a file of two bundles in both, and picks the fields it knows', () => {
    const { bundles } = bundlesOf({
      bundles: {
        'ui-1': { build: 'pool', files: ['x.js', 'c.js'], size: 3 },
        exposed: { build: 'a-later-kind', files: ['c.js'] },
      },
    });

    expect(bundles).toEqual({
      'ui-1': { build: 'pool', files: ['http://a/x.js', 'http://a/c.js'] },
      exposed: { build: 'a-later-kind', files: ['http://a/c.js'] },
    });
  });

  it.each([
    ['none, as an older build writes', {}],
    ['null', { bundles: null }],
    ['a list', { bundles: [{ build: 'pool', files: ['x.js'] }] }],
    ['text', { bundles: 'pool' }],
    ['a null row', { bundles: { ok: { build: 'pool', files: ['x.js'] }, bad: null } }],
    ['a list as row', { bundles: { bad: ['x.js'] } }],
    ['no build', { bundles: { bad: { files: ['x.js'] } } }],
    ['a build that is no text', { bundles: { bad: { build: { a: 1 }, files: ['x.js'] } } }],
    ['no files', { bundles: { bad: { build: 'pool' } } }],
    ['text as files', { bundles: { bad: { build: 'pool', files: 'x.js' } } }],
    ['an object as files', { bundles: { bad: { build: 'pool', files: { flatMap: 1 } } } }],
  ])('leaves out the bundles, not the files, with %s', (_, graph) => {
    expect(bundlesOf(graph)).not.toHaveProperty('bundles');
  });

  it('skips a file name that leaves the folder', () => {
    const files = ['../b/x.js', '%2e%2e', 'http://b/x.js', '', null, 7, ['x.js'], 'x.js'];

    expect(bundlesOf({ bundles: { m: { build: 'package', files } } }).bundles).toEqual({
      m: { build: 'package', files: ['http://a/x.js'] },
    });
  });

  it('lists a bundle named __proto__ like any other', () => {
    const { bundles } = bundlesOf(
      JSON.parse('{"bundles":{"__proto__":{"build":"pool","files":["x.js"]}}}')
    );

    expect(Object.entries(bundles!)).toEqual([
      ['__proto__', { build: 'pool', files: ['http://a/x.js'] }],
    ]);
    expect(Object.getPrototypeOf(bundles)).toBe(Object.prototype);
  });
});

describe('remotes without a graph', () => {
  it('says why, and never fails the others', () => {
    const invalid = {
      html: { text: '<!doctype html>' },
      empty: { text: '' },
      none: ok({}),
      null: ok(null),
      list: ok({ files: [{}] }),
      string: ok({ files: 'abc' }),
      'null-row': ok({ files: { 'c.js': {}, 'x.js': null } }),
      'true-row': ok({ files: { 'c.js': {}, 'x.js': true } }),
      'text-list': ok({ files: { 'x.js': { static: 'abc' } } }),
      'null-list': ok({ files: { 'x.js': { dynamic: null } } }),
    };
    const gone = { missing: { reason: 'http', status: 404 } };
    const answers: Record<string, FetchedGraph> = {
      ok: ok({ files: { 'c.js': {} } }),
      gone,
      ...invalid,
    };
    const page = pageOf({
      ...Object.fromEntries(
        Object.keys(answers).map(host => [host, { exposes: { './x': 'x.js' } }])
      ),
      off: { graph: null },
      up: { graph: '../nf-graph.json' },
      dots: { graph: '%2e%2e' },
      url: { graph: 'http://b/nf-graph.json' },
      odd: { graph: { a: 1 } },
    });
    const { remotes, files } = build(
      page,
      Object.fromEntries(
        Object.entries(answers).map(([host, answer]) => [`http://${host}/nf-graph.json`, answer])
      )
    );

    const missing = Object.entries(remotes).map(([name, remote]) => [name, remote.missing]);
    expect(Object.fromEntries(missing)).toEqual({
      ok: undefined,
      gone: gone.missing,
      ...Object.fromEntries(Object.keys(invalid).map(name => [name, { reason: 'invalid' }])),
      off: { reason: 'no-graph' },
      up: { reason: 'bad-name' },
      dots: { reason: 'bad-name' },
      url: { reason: 'bad-name' },
      odd: { reason: 'bad-name' },
    });
    for (const name of ['off', 'up', 'dots', 'url', 'odd'])
      expect(graphUrlOf(page.remotes[name]!)).toBeUndefined();
    // Unknown, not "imports nothing", and nothing of a graph that is only half right.
    expect(files['http://null-row/x.js']).toEqual({ remote: 'null-row', exposes: ['./x'] });
    expect(files).not.toHaveProperty(['http://null-row/c.js']);
  });
});
