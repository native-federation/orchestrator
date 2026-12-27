import type { DenseSharedInfo, ImportMap, RemoteEntry, SharedExternal } from 'lib/core/1.domain';
import { npmPackageOf } from 'lib/core/1.domain/externals/specifier';
import { mockVersionRemote } from '../domain/externals/version.mock';
import { withBareChunks, eagerRows } from 'lib/testing/chunk-specifiers';
import { CHUNK_PREFIX } from './generate-portfolio';
import { findIncoherentRemotes, findSplitRemotes, packageOfInScope } from './no-tear';
import {
  BREAKS,
  importsFrom,
  packageOfAsShipped,
  pageFaults,
  pageTears,
  resolve,
} from './page-graph';

const file = (specifier: string) => `${specifier.replace(/\W/g, '_')}.js`;

// The generator's prefix, so a flat chunk record reads as one; a build's bare names are read verbatim.
const chunkKey = (name: string) => `${CHUNK_PREFIX}/${name}`;

const info = (
  packageName: string,
  entries: string[],
  { version = '1.0.0' }: { version?: string } = {}
): DenseSharedInfo => ({
  packageName,
  version,
  requiredVersion: `^${version}`,
  singleton: true,
  strictVersion: false,
  entries: Object.fromEntries(entries.map(s => [s, file(s)])),
});

const entry = (
  name: string,
  shared: DenseSharedInfo[],
  eager: Record<string, string[]> = {}
): RemoteEntry => ({
  $version: 'v5',
  name,
  url: `http://${name}/remoteEntry.json`,
  remoteEntryUrl: `http://${name}/remoteEntry.json`,
  exposes: [],
  shared: shared.map(s => (s.packageName in eager ? { ...s, preload: true } : s)),
  chunks: eagerRows(eager),
});

const bare = (remote: RemoteEntry, ...lazy: string[]) => withBareChunks(remote, CHUNK_PREFIX, lazy);

describe('resolve', () => {
  // Import maps: the longest scope prefix of the importing file's URL that maps the specifier wins, then
  // `imports`; the remote that started the chain plays no part.
  it('resolves through the closest referrer', () => {
    const map: ImportMap = {
      imports: { dep: 'http://g/dep.js' },
      scopes: {
        'http://l/': { dep: 'http://l/dep.js', other: 'http://l/other.js' },
        'http://l/sub/': { dep: 'http://s/dep.js' },
      },
    };

    expect(resolve(map, 'dep', 'http://m/x.js')).toBe('http://g/dep.js');
    expect(resolve(map, 'dep', 'http://l/x.js')).toBe('http://l/dep.js');
    expect(resolve(map, 'dep', 'http://l/sub/x.js')).toBe('http://s/dep.js');
    expect(resolve(map, 'other', 'http://l/sub/x.js')).toBe('http://l/other.js');
    expect(resolve(map, 'nope', 'http://l/x.js')).toBeUndefined();
  });

  // The rest of the WHATWG import-map rules no generated map uses yet: package keys ending in `/` map every
  // specifier below them, and a scope key without a trailing `/` matches that one URL only.
  it('resolves trailing-slash keys and exact scope keys as a browser does', () => {
    const map: ImportMap = {
      imports: { 'p/': 'http://g/p/', 'p/deep/': 'http://g/deep/', 'p/x': 'http://g/x.js' },
      scopes: { 'http://l/a.js': { 'p/x': 'http://l/x.js' } },
    };

    expect(resolve(map, 'p/y.js', 'http://m/')).toBe('http://g/p/y.js');
    expect(resolve(map, 'p/deep/z.js', 'http://m/')).toBe('http://g/deep/z.js');
    expect(resolve(map, 'p/x', 'http://m/')).toBe('http://g/x.js');
    expect(resolve(map, 'p/x', 'http://l/a.js')).toBe('http://l/x.js');
    expect(resolve(map, 'p/x', 'http://l/a.jsx')).toBe('http://g/x.js');
  });
});

describe('resolve of a relative specifier', () => {
  // It is the importing file's own sibling whoever started the chain, unless the map has a row for that URL.
  it('resolves against the importing file, then through rows for that URL', () => {
    const map: ImportMap = {
      imports: { 'http://l/b.js': 'http://g/b.js' },
      scopes: { 'http://l/': { a: 'http://l/a.js' } },
    };

    expect(resolve(map, './a.js', 'http://l/x.js')).toBe('http://l/a.js');
    expect(resolve(map, './a.js', 'http://m/x.js')).toBe('http://m/a.js');
    expect(resolve(map, './b.js', 'http://l/x.js')).toBe('http://g/b.js');
  });
});

describe('pageFaults', () => {
  it('passes a page where every remote runs each package from one build', () => {
    const entries = [
      entry('h', [info('p', ['p', 'p/sub'])]),
      entry('r', [info('p', ['p', 'p/sub'])]),
    ];
    const importMap = { imports: { p: 'http://h/p.js', 'p/sub': 'http://h/p_sub.js' } };

    expect(pageFaults({ importMap, entries })).toEqual({});
  });

  // The tag-based oracle (`no-tear.ts`) reads a same-tag mix as coherent, since copies of one version
  // were taken to be interchangeable; two builds of one package are two module instances all the same.
  it('reads a plain unchunked stitch at one tag as stitched, which the tag-based oracle passes', () => {
    const entries = [
      entry('a', [info('m1', ['m1', 'm1/sub'])]),
      entry('b', [info('m1', ['m1', 'm1/sub'])]),
    ];
    const importMap = { imports: { m1: 'http://b/m1.js', 'm1/sub': 'http://a/m1_sub.js' } };
    const share = (...remotes: [string, string[]][]) => ({
      dirty: false,
      versions: [
        {
          tag: '1.0.0',
          host: false,
          action: 'share' as const,
          remotes: remotes.map(([name, entries]) =>
            mockVersionRemote(name, entries[0], {
              entries: Object.fromEntries(entries.map(s => [s, file(s)])),
            })
          ),
        },
      ],
    });
    const members: Record<string, SharedExternal> = {
      m1: share(['a', ['m1', 'm1/sub']], ['b', ['m1', 'm1/sub']]),
    };
    const scopeUrls = { a: 'http://a/', b: 'http://b/' };

    const packageOf = packageOfInScope(members);
    expect(findIncoherentRemotes({ importMap, members, scopeUrls, packageOf })).toEqual([]);
    expect(findSplitRemotes({ importMap, members, scopeUrls, packageOf })).toEqual([]);
    expect(pageFaults({ importMap, entries })).toEqual({
      a: { stitched: ['m1: a b'] },
      b: { stitched: ['m1: a b'] },
    });
    expect(pageFaults({ importMap, entries }, BREAKS)).toEqual({});
  });

  it('reads a stitched chunked package as torn: both builds load their internals', () => {
    const host = bare(entry('h', [info('p', ['p'])], { p: ['chunk-p.js'] }));
    const lender = bare(entry('l', [info('p', ['p', 'p/sub'])], { p: ['chunk-p.js'] }));
    const importMap = {
      imports: {
        p: 'http://h/p.js',
        'p/sub': 'http://l/p_sub.js',
        [chunkKey('chunk-p')]: 'http://h/chunk-p.js',
      },
      scopes: { 'http://l/': { [chunkKey('chunk-p')]: 'http://l/chunk-p.js' } },
    };

    expect(pageFaults({ importMap, entries: [host, lender] })).toEqual({
      l: { stitched: ['p: h* l*'], torn: ['p: h l'] },
    });
  });

  // The same page with relative chunks: no row maps them, so each file loads its own build's copy.
  it('reads a stitched package with relative chunks as torn too, and the chunks as no repeat', () => {
    const host = entry('h', [info('p', ['p'])], { p: ['chunk-p.js'] });
    const lender = entry('l', [info('p', ['p', 'p/sub'])], { p: ['chunk-p.js'] });
    const importMap = { imports: { p: 'http://h/p.js', 'p/sub': 'http://l/p_sub.js' } };

    expect(pageFaults({ importMap, entries: [host, lender] })).toEqual({
      l: { stitched: ['p: h* l*'], torn: ['p: h l'] },
    });
  });

  it("reads one build's chunk beside another build's unchunked root as torn", () => {
    const host = entry('h', [info('p', ['p'])]);
    const lender = bare(entry('l', [info('p', ['p', 'p/sub'])], { p: ['chunk-p.js'] }));
    const importMap = {
      imports: { p: 'http://h/p.js', 'p/sub': 'http://l/p_sub.js' },
      scopes: { 'http://l/': { [chunkKey('chunk-p')]: 'http://l/chunk-p.js' } },
    };

    expect(pageFaults({ importMap, entries: [host, lender] }, BREAKS)).toEqual({
      l: { torn: ['p: h l'] },
    });
  });

  // A borrowed file binds its other imports where it lives, so the host runs the lender's `dep`:
  // two unchunked roots, each carrying its own internals.
  it('reads a dependency resolved through the lender scope as two instances', () => {
    const h = entry('h', [info('p', ['p', 'p/sub']), info('dep', ['dep'])]);
    const l = entry('l', [info('p', ['p', 'p/sub']), info('dep', ['dep'], { version: '2.0.0' })]);
    const importMap = {
      imports: { p: 'http://h/p.js', 'p/sub': 'http://l/p_sub.js', dep: 'http://h/dep.js' },
      scopes: { 'http://l/': { dep: 'http://l/dep.js' } },
    };
    const importsOf = importsFrom({ 'p/sub': ['dep'] });

    expect(pageFaults({ importMap, entries: [h, l], importsOf }, BREAKS)).toEqual({
      h: { torn: ['dep: h l'], twice: ['dep: http://h/dep.js http://l/dep.js'] },
    });
  });

  // An entrypoint served from a build whose chunks the map never maps.
  it('reads an unmapped chunk as unresolved', () => {
    const l = bare(entry('l', [info('p', ['p'])], { p: ['chunk-b.js'] }));

    expect(pageFaults({ importMap: { imports: { p: 'http://l/p.js' } }, entries: [l] })).toEqual({
      l: { unresolved: [`http://l/p.js -> ${chunkKey('chunk-b')}`] },
    });
  });

  it('reads an unmapped lazy bare chunk as unresolved, though no owner lists it', () => {
    const l = bare(entry('l', [info('p', ['p'])]), 'chunk-lazy.js');
    const imports = { p: 'http://l/p.js' };
    const scopes = { 'http://l/': { [chunkKey('chunk-lazy')]: 'http://l/chunk-lazy.js' } };

    expect(pageFaults({ importMap: { imports }, entries: [l] })).toEqual({
      l: { unresolved: [`http://l/p.js -> ${chunkKey('chunk-lazy')}`] },
    });
    expect(pageFaults({ importMap: { imports, scopes }, entries: [l] })).toEqual({});
  });

  // Only a record's own chunks: q owns none, so it imports no chunk of p.
  it('follows the chunks a record owns, and a flat chunk record from every file', () => {
    const l = bare(
      entry(
        'l',
        [info('p', ['p']), info('q', ['q']), info(chunkKey('chunk-all'), [chunkKey('chunk-all')])],
        { p: ['chunk-p.js'] }
      )
    );
    const importMap = { imports: { p: 'http://l/p.js', q: 'http://l/q.js' } };

    expect(pageFaults({ importMap, entries: [l] })).toEqual({
      l: {
        unresolved: [
          `http://l/p.js -> ${chunkKey('chunk-all')}`,
          `http://l/p.js -> ${chunkKey('chunk-p')}`,
          `http://l/q.js -> ${chunkKey('chunk-all')}`,
        ],
      },
    });
  });

  it('reads the scope URL from `scopeUrls` when given', () => {
    const r = entry('r', [info('p', ['p'])]);
    const importMap = { imports: { p: 'http://cdn/r/p.js' } };

    expect(pageFaults({ importMap, entries: [r], scopeUrls: { r: 'http://cdn/r/' } })).toEqual({});
    // Without it r's files live at http://r/, so the map's URL is no file r publishes.
    expect(pageFaults({ importMap, entries: [r] })).toEqual({
      r: { unresolved: ['http://r/ -> p'] },
    });
  });

  // The map sends p/sub to a file h does not ship: the page gets a 404 for h's own import and for p's.
  it('reads a mapped URL no build publishes as unresolved', () => {
    const h = entry('h', [info('p', ['p', 'p/sub'])]);
    const importMap = { imports: { p: 'http://h/p.js', 'p/sub': 'http://h/nope.js' } };

    expect(pageFaults({ importMap, entries: [h] })).toEqual({
      h: { unresolved: ['http://h/ -> p/sub', 'http://h/p.js -> p/sub'] },
    });
  });
  // A winner- or consumer-scope leak is a separate defect from a package running from two builds, so
  // specs see it only on request; a leak from a stitched importer stays in.
  it('leaves out a package only a scope leak brings in, unless asked for leaks', () => {
    const w = entry('w', [info('p', ['p']), info('dep', ['dep'], { version: '2.0.0' })]);
    const r = entry('r', [info('p', ['p']), info('dep', ['dep'])]);
    const importMap = {
      imports: { p: 'http://w/p.js', dep: 'http://r/dep.js' },
      scopes: { 'http://w/': { dep: 'http://w/dep.js' } },
    };
    const input = { importMap, entries: [w, r], importsOf: importsFrom({ p: ['dep'] }) };

    expect(pageFaults(input)).toEqual({});
    expect(pageFaults(input, BREAKS, { leaks: true })).toEqual({
      r: { torn: ['dep: r w'], twice: ['dep: http://r/dep.js http://w/dep.js'] },
    });
  });
});

describe('pageTears', () => {
  // A host gap: the host's own file imports an entrypoint nobody maps for it.
  it("reports a host's own unresolved import under the host", () => {
    const h = entry('h', [info('p', ['p'])]);
    const importMap = { imports: { p: 'http://h/p.js' } };
    const importsOf = importsFrom({ p: ['q/sub'] });

    expect(pageTears({ importMap, entries: [h], hosts: ['h'], importsOf })).toEqual([
      { remote: 'h', host: true, unresolved: ['http://h/p.js -> q/sub'], causes: {} },
    ]);
  });

  it('walks a host like any remote and marks it', () => {
    const h = entry('h', [info('p', ['p', 'p/sub'])]);
    const l = entry('l', [info('p', ['p', 'p/sub'])]);
    const importMap = { imports: { p: 'http://h/p.js', 'p/sub': 'http://l/p_sub.js' } };

    expect(pageTears({ importMap, entries: [h, l], hosts: ['h'] })).toEqual([
      { remote: 'h', host: true, stitched: ['p: h l'], causes: { p: ['direct'] } },
      { remote: 'l', host: false, stitched: ['p: h l'], causes: { p: ['direct'] } },
    ]);
  });

  // `r` ships only `p/b` and runs l's; that file imports its sibling `p/a`, which resolves to h's.
  it('names a sibling import from another build', () => {
    const h = entry('h', [info('p', ['p/a'])]);
    const l = entry('l', [info('p', ['p/a', 'p/b'])]);
    const r = entry('r', [info('p', ['p/b'])]);
    const importMap = { imports: { 'p/a': 'http://h/p_a.js', 'p/b': 'http://l/p_b.js' } };

    expect(pageTears({ importMap, entries: [h, l, r] }).find(t => t.remote === 'r')).toEqual({
      remote: 'r',
      host: false,
      stitched: ['p: h l'],
      causes: { p: ['sibling'] },
    });
  });

  it('names a winner-scope leak from a stitched importer', () => {
    const h = entry('h', [info('p', ['p', 'p/sub']), info('dep', ['dep'])]);
    const l = entry('l', [info('p', ['p', 'p/sub']), info('dep', ['dep'], { version: '2.0.0' })]);
    const importMap = {
      imports: { p: 'http://h/p.js', 'p/sub': 'http://l/p_sub.js', dep: 'http://h/dep.js' },
      scopes: { 'http://l/': { dep: 'http://l/dep.js' } },
    };
    const importsOf = importsFrom({ 'p/sub': ['dep'] });

    expect(pageTears({ importMap, entries: [h, l], importsOf })[0]?.causes).toEqual({
      p: ['direct'],
      dep: ['winner-scope-from-stitched'],
    });
  });

  // One build per package, yet the provider's own scope binds a second `dep` for every consumer.
  it('names a winner-scope leak from an unstitched provider', () => {
    const w = entry('w', [info('p', ['p']), info('dep', ['dep'], { version: '2.0.0' })]);
    const r = entry('r', [info('p', ['p']), info('dep', ['dep'])]);
    const importMap = {
      imports: { p: 'http://w/p.js', dep: 'http://r/dep.js' },
      scopes: { 'http://w/': { dep: 'http://w/dep.js' } },
    };
    const importsOf = importsFrom({ p: ['dep'] });

    expect(pageTears({ importMap, entries: [w, r], importsOf })).toEqual([
      {
        remote: 'r',
        host: false,
        stitched: ['dep: r w'],
        torn: ['dep: r w'],
        twice: ['dep: http://r/dep.js http://w/dep.js'],
        causes: { dep: ['winner-scope'] },
      },
    ]);
  });

  // `r` scopes its own `dep`, but the global `p` it runs binds the global one.
  it('names a consumer-scope leak', () => {
    const w = entry('w', [info('p', ['p']), info('dep', ['dep'])]);
    const r = entry('r', [info('p', ['p']), info('dep', ['dep'], { version: '2.0.0' })]);
    const importMap = {
      imports: { p: 'http://w/p.js', dep: 'http://w/dep.js' },
      scopes: { 'http://r/': { dep: 'http://r/dep.js' } },
    };
    const importsOf = importsFrom({ p: ['dep'] });

    expect(pageTears({ importMap, entries: [w, r], importsOf })).toEqual([
      {
        remote: 'r',
        host: false,
        stitched: ['dep: r w'],
        torn: ['dep: r w'],
        twice: ['dep: http://r/dep.js http://w/dep.js'],
        causes: { dep: ['consumer-scope'] },
      },
    ]);
  });

  // Declared apart, `@s/c/t` and `@s/c/t/sort` are two records, so they are two packages, and
  // `sort` importing `t` crosses packages. Scoping `t` alone for r leaves the global `sort` binding the shell's
  // `t`: the double instance a shared `pool` label (or core's `.package()`, one record) prevents.
  it('names a consumer-scope leak between nested declared libraries', () => {
    const declared = (version?: string): DenseSharedInfo[] => [
      info('@s/c/t', ['@s/c/t'], { version }),
      info('@s/c/t/sort', ['@s/c/t/sort'], { version }),
    ];
    const shell = entry('shell', declared());
    const r = entry('r', declared('2.0.0'));
    const importsOf = importsFrom({ '@s/c/t/sort': ['@s/c/t'] });
    const imports = {
      '@s/c/t': 'http://shell/_s_c_t.js',
      '@s/c/t/sort': 'http://shell/_s_c_t_sort.js',
    };

    const tAlone = { imports, scopes: { 'http://r/': { '@s/c/t': 'http://r/_s_c_t.js' } } };
    expect(pageTears({ importMap: tAlone, entries: [shell, r], importsOf })).toEqual([
      {
        remote: 'r',
        host: false,
        stitched: ['@s/c/t: r shell'],
        torn: ['@s/c/t: r shell'],
        twice: ['@s/c/t: http://r/_s_c_t.js http://shell/_s_c_t.js'],
        causes: { '@s/c/t': ['consumer-scope'] },
      },
    ]);

    // Scoped together, r's own `sort` binds r's own `t`.
    const together = {
      imports,
      scopes: {
        'http://r/': { '@s/c/t': 'http://r/_s_c_t.js', '@s/c/t/sort': 'http://r/_s_c_t_sort.js' },
      },
    };
    expect(pageTears({ importMap: together, entries: [shell, r], importsOf })).toEqual([]);
  });
});

describe('packageOfAsShipped', () => {
  const copy = (packageName: string, specifiers: string[]) => ({ packageName, specifiers });
  // A record named by its npm package, as a build that declares nothing ships it.
  const npm = (specifier: string) => ({
    packageName: npmPackageOf(specifier),
    specifiers: [specifier],
  });
  const packages = (copies: Parameters<typeof packageOfAsShipped>[0], specifiers: string[]) => {
    const packageOf = packageOfAsShipped(copies);
    return Object.fromEntries(specifiers.map(s => [s, packageOf(s)]));
  };
  const SPECIFIERS = ['@s/c', '@s/c/table', '@s/c/collapse', 'lib/sub'];

  it('follows the npm name rule for what no copy ships', () => {
    expect(packages([npm('@s/c/table')], SPECIFIERS)).toEqual({
      '@s/c': '@s/c',
      '@s/c/table': '@s/c',
      '@s/c/collapse': '@s/c',
      'lib/sub': 'lib',
    });
  });

  it('keeps each package builds publish deeper than an npm name', () => {
    expect(
      packages(
        [copy('@s/c/table', ['@s/c/table']), copy('@s/c/collapse', ['@s/c/collapse'])],
        SPECIFIERS
      )
    ).toEqual({
      '@s/c': '@s/c',
      '@s/c/table': '@s/c/table',
      '@s/c/collapse': '@s/c/collapse',
      'lib/sub': 'lib',
    });
  });

  it('joins a package into the npm package another copy of it is named by, and only that one', () => {
    expect(
      packages(
        [
          copy('@s/c/table', ['@s/c/table']),
          copy('@s/c/collapse', ['@s/c/collapse']),
          npm('@s/c/table'),
        ],
        SPECIFIERS
      )
    ).toEqual({
      '@s/c': '@s/c',
      '@s/c/table': '@s/c',
      '@s/c/collapse': '@s/c/collapse',
      'lib/sub': 'lib',
    });
  });

  it('joins a package into a wider package that ships one of its entries', () => {
    expect(
      packages(
        [copy('@s/c/table', ['@s/c/table', '@s/c/table/sort']), copy('@s/c', ['@s/c/table/sort'])],
        ['@s/c/table', '@s/c/table/sort']
      )
    ).toEqual({ '@s/c/table': '@s/c', '@s/c/table/sort': '@s/c' });
  });
});

describe('pageFaults with declared packages', () => {
  // a and b each publish table and collapse as packages of their own; the map serves one from each.
  const importMap = {
    imports: {
      '@s/c/table': 'http://a/_s_c_table.js',
      '@s/c/collapse': 'http://b/_s_c_collapse.js',
    },
  };

  it('reads two declared packages from two builds as no stitch', () => {
    const entries = [
      entry('a', [info('@s/c/table', ['@s/c/table']), info('@s/c/collapse', ['@s/c/collapse'])]),
      entry('b', [info('@s/c/table', ['@s/c/table']), info('@s/c/collapse', ['@s/c/collapse'])]),
    ];
    expect(pageFaults({ importMap, entries })).toEqual({});
  });

  it('reads them as one stitched package once a build ships them under their npm package', () => {
    // The merged `@s/c` then has two roots, a's table and collapse: safe, both only count as internals.
    const entries = [
      entry('a', [info('@s/c/table', ['@s/c/table']), info('@s/c/collapse', ['@s/c/collapse'])]),
      entry('b', [info('@s/c', ['@s/c/table', '@s/c/collapse'])]),
    ];
    expect(pageFaults({ importMap, entries })).toEqual({
      a: { stitched: ['@s/c: a b'] },
      b: { stitched: ['@s/c: a b'] },
    });
  });
  it('merges packages per share scope: an npm-named record in another scope leaves them apart', () => {
    const entries = [
      entry('a', [info('@s/c/table', ['@s/c/table']), info('@s/c/collapse', ['@s/c/collapse'])]),
      entry('b', [info('@s/c/table', ['@s/c/table']), info('@s/c/collapse', ['@s/c/collapse'])]),
      entry('c', [{ ...info('@s/c', ['@s/c/table', '@s/c/collapse']), shareScope: 'team' }]),
    ];
    const scoped = {
      ...importMap,
      scopes: {
        'http://c/': {
          '@s/c/table': 'http://c/_s_c_table.js',
          '@s/c/collapse': 'http://c/_s_c_collapse.js',
        },
      },
    };
    expect(pageFaults({ importMap: scoped, entries })).toEqual({});
  });
});
