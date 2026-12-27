import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { convertV4RemoteEntry } from './convert-v4-remote-entry';
import { checkV5Entry } from 'lib/testing/v5-entry';
import type { FederationInfo } from 'lib/core/1.domain';

/**
 * One row per v4 input shape the converter handles. Inputs are written in the shapes core 4.x
 * published; every output must also pass `checkV5Entry`. v4 named chunks `@nf-internal/<file stem>`
 * whatever the host's core does, so the expected names spell that rule out.
 */

// What a provider hands the converter: parsed JSON, typed only by the field the gate read.
const v4 = (json: object) => json as { $version?: string };

const convert = (json: object): FederationInfo => {
  const out = convertV4RemoteEntry(v4(json));
  expect(checkV5Entry(out)).toEqual([]);
  return out;
};

const meta = { singleton: true, strictVersion: true, requiredVersion: '^1.0.0', version: '1.0.0' };
const flat = (packageName: string, outFileName: string, extra: object = {}) => ({
  ...meta,
  packageName,
  outFileName,
  ...extra,
});
const dense = (packageName: string, entries: Record<string, string>, extra: object = {}) => ({
  ...meta,
  packageName,
  entries,
  ...extra,
});
// A core 4.x flat-chunking pseudo-external, as `addChunksToResult` wrote it.
const flatChunk = (file: string) => ({
  singleton: false,
  strictVersion: false,
  version: '0.0.0',
  requiredVersion: '0.0.0',
  packageName: `@nf-internal/${file.replace(/\.js$/, '')}`,
  outFileName: file,
});

describe('convertV4RemoteEntry', () => {
  it.each([
    ['missing (core <=4.3.0, v3)', {}],
    ["'v4'", { $version: 'v4' }],
  ])('converts a $version %s to v5, exposes defaulting to []', (_, version) => {
    expect(convert({ ...version, name: 'r', shared: [] })).toEqual({
      $version: 'v5',
      name: 'r',
      exposes: [],
      shared: [],
    });
  });

  it('groups <=4.9 flat shared records by npm name', () => {
    const out = convert({
      name: 'r',
      exposes: [],
      shared: [
        flat('@a/core', 'a_core.js'),
        flat('@a/core/http', 'a_core_http.js'),
        flat('tslib', 'tslib.js'),
      ],
    });

    expect(out.shared).toEqual([
      dense('@a/core', { '@a/core': 'a_core.js', '@a/core/http': 'a_core_http.js' }),
      dense('tslib', { tslib: 'tslib.js' }),
    ]);
  });

  it("keeps the first flat record's `dev` on its group, outside the grouping key", () => {
    // As densifyExternals: `dev` differs per entrypoint, so it neither splits the group nor is merged.
    const out = convert({
      name: 'r',
      exposes: [],
      shared: [
        flat('@a/core', 'a_core.js', { dev: { entryPoint: 'src/a/core.ts' } }),
        flat('@a/core/http', 'a_core_http.js', { dev: { entryPoint: 'src/a/http.ts' } }),
      ],
    });

    expect(out.shared).toEqual([
      dense(
        '@a/core',
        { '@a/core': 'a_core.js', '@a/core/http': 'a_core_http.js' },
        { dev: { entryPoint: 'src/a/core.ts' } }
      ),
    ]);
  });

  it('passes <=4.9 dense shared records through', () => {
    const records = [
      dense('@a/core', { '@a/core': 'a_core.js' }, { pool: 'a', shareScope: 'team' }),
      // A declared package named by a secondary stays its own package.
      dense('@a/core/testing', { '@a/core/testing': 'a_core_testing.js' }),
    ];

    expect(convert({ name: 'r', exposes: [], shared: records }).shared).toEqual(records);
  });

  it("lists a bundle's chunks by name, none eager, and drops `bundle`", () => {
    const out = convert({
      $version: 'v4',
      name: 'r',
      exposes: [],
      shared: [dense('@a/core', { '@a/core': 'a_core.js' }, { bundle: 'browser-a_core' })],
      chunks: { 'browser-a_core': ['chunk-AAA.js', './chunk-BBB.mjs', 'lazy/chunk-CCC.cjs'] },
    });

    expect(out.shared).toEqual([dense('@a/core', { '@a/core': 'a_core.js' })]);
    expect(out.chunks).toBeUndefined();
    expect(out.chunkImports).toEqual({
      '@nf-internal/chunk-AAA': 'chunk-AAA.js',
      '@nf-internal/chunk-BBB': './chunk-BBB.mjs',
      '@nf-internal/lazy/chunk-CCC': 'lazy/chunk-CCC.cjs',
    });
  });

  it('lists `mapping-or-exposed` chunks by name, eager only where a 4.10 module says so', () => {
    const out = convert({
      $version: 'v4',
      name: 'r',
      exposes: [
        { key: './a', outFileName: 'a.js' },
        {
          key: './b',
          outFileName: 'b.js',
          chunks: { '@nf-internal/chunk-SHARED': { file: 'chunk-SHARED.js', initial: true } },
        },
      ],
      shared: [],
      chunks: { 'mapping-or-exposed': ['chunk-SHARED.js', 'chunk-OTHER.js'] },
    });

    expect(out.exposes).toEqual([
      { key: './a', outFileName: 'a.js' },
      { key: './b', outFileName: 'b.js' },
    ]);
    expect(out.chunks).toEqual({ exposed: { exposes: { './b': ['chunk-SHARED.js'] } } });
    expect(out.chunkImports).toEqual({
      '@nf-internal/chunk-SHARED': 'chunk-SHARED.js',
      '@nf-internal/chunk-OTHER': 'chunk-OTHER.js',
    });
  });

  // The scoped path maps them under their own key and the remote's scope, as a 4.x host did. Chunks in a
  // directory share a name prefix that grouping by npm name would merge.
  it('passes flat-chunking pseudo-externals through as singleton: false dense records', () => {
    const out = convert({
      name: 'r',
      exposes: [],
      shared: [
        flat('tslib', 'tslib.js'),
        flatChunk('lazy/chunk-AAA.js'),
        flatChunk('lazy/chunk-BBB.js'),
      ],
    });

    const chunkRecord = (name: string, file: string) => ({
      singleton: false,
      strictVersion: false,
      version: '0.0.0',
      requiredVersion: '0.0.0',
      packageName: name,
      entries: { [name]: file },
    });
    expect(out.shared).toEqual([
      dense('tslib', { tslib: 'tslib.js' }),
      chunkRecord('@nf-internal/lazy/chunk-AAA', 'lazy/chunk-AAA.js'),
      chunkRecord('@nf-internal/lazy/chunk-BBB', 'lazy/chunk-BBB.js'),
    ]);
  });

  // A flat-chunking build imports its own chunks relatively (`./chunk-x.js`) where the remoteEntry does not
  // list them; the browser resolves those against the importer, so the converter has nothing to add.
  it('adds no chunks a flat-chunking entry does not list', () => {
    const out = convert({
      name: 'r',
      exposes: [{ key: './a', outFileName: 'a.js' }],
      shared: [flat('tslib', 'tslib.js', { bundle: 'browser-tslib' })],
    });

    expect(out.exposes).toEqual([{ key: './a', outFileName: 'a.js' }]);
    expect(out.shared).toEqual([dense('tslib', { tslib: 'tslib.js' })]);
  });

  it("splits a 4.10 module's `exposes[].chunks` into its eager files and the names of all", () => {
    const chunks = {
      '@nf-internal/chunk-INIT': { file: 'chunk-INIT.js', initial: true as const },
      '@nf-internal/chunk-LAZY': { file: 'chunk-LAZY.js' },
      '@nf-internal/a-dep': { file: 'chunk-DEP.js', initial: true as const },
      // A second name for a file already listed: preloaded once.
      '@nf-internal/b-dep': { file: 'chunk-DEP.js', initial: true as const },
    };

    const out = convert({
      $version: 'v4',
      name: 'r',
      exposes: [{ key: './a', outFileName: 'a.js', chunks }],
      shared: [],
      chunks: { 'mapping-or-exposed': [] },
    });

    expect(out.exposes).toEqual([{ key: './a', outFileName: 'a.js' }]);
    expect(out.chunks).toEqual({
      exposed: { exposes: { './a': ['chunk-DEP.js', 'chunk-INIT.js'] } },
    });
    expect(out.chunkImports).toEqual({
      '@nf-internal/chunk-INIT': 'chunk-INIT.js',
      '@nf-internal/chunk-LAZY': 'chunk-LAZY.js',
      '@nf-internal/a-dep': 'chunk-DEP.js',
      '@nf-internal/b-dep': 'chunk-DEP.js',
    });
  });

  // The same files the relative imports reach, so mapping them adds no second instance (LEGACY_DIFFS E1).
  it("keeps a 4.10 flat-chunking module's `exposes[].chunks` beside the pseudo-externals", () => {
    const chunks = { '@nf-internal/chunk-AAA': { file: 'chunk-AAA.js', initial: true as const } };

    const out = convert({
      $version: 'v4',
      name: 'r',
      exposes: [{ key: './a', outFileName: 'a.js', chunks }],
      shared: [flatChunk('chunk-AAA.js')],
    });

    expect(out.exposes).toEqual([{ key: './a', outFileName: 'a.js' }]);
    expect(out.chunks).toEqual({ exposed: { exposes: { './a': ['chunk-AAA.js'] } } });
    expect(out.chunkImports).toEqual({ '@nf-internal/chunk-AAA': 'chunk-AAA.js' });
    expect(out.shared.map(s => s.entries)).toEqual([{ '@nf-internal/chunk-AAA': 'chunk-AAA.js' }]);
  });

  it("makes a 4.10 `preload` record's whole bundle eager", () => {
    const out = convert({
      $version: 'v4',
      name: 'r',
      exposes: [],
      shared: [
        dense('@a/core', { '@a/core': 'a_core.js' }, { preload: true, bundle: 'browser-a_core' }),
        dense('rxjs', { rxjs: 'rxjs.js' }, { bundle: 'browser-rxjs' }),
      ],
      chunks: { 'browser-a_core': ['chunk-A1.js', 'chunk-A2.js'], 'browser-rxjs': ['chunk-R.js'] },
    });

    expect(out.chunks).toEqual({
      'browser-a_core': { packages: ['@a/core'], eager: ['chunk-A1.js', 'chunk-A2.js'] },
    });
    expect(Object.values(out.chunkImports!)).toEqual(['chunk-A1.js', 'chunk-A2.js', 'chunk-R.js']);
  });

  // Core 4 bundles a pool together; the row names all of it, as core 5's does, and lists each file once.
  it("names every package of a `preload` record's bundle, its chunks sorted", () => {
    const bundle = 'browser-shared';
    const out = convert({
      $version: 'v4',
      name: 'r',
      exposes: [],
      shared: [
        dense('rxjs', { rxjs: 'rxjs.js' }, { bundle }),
        dense('@a/core', { '@a/core': 'a_core.js' }, { bundle, preload: true }),
      ],
      chunks: { [bundle]: ['chunk-Z.js', 'chunk-A.js', 'chunk-Z.js'] },
    });

    expect(out.chunks).toEqual({
      [bundle]: { packages: ['@a/core', 'rxjs'], eager: ['chunk-A.js', 'chunk-Z.js'] },
    });
  });

  // The row must name the record the flat ones become, not the entry point they were listed by.
  it('names the package of flat `preload` records once', () => {
    const extra = { bundle: 'browser-a', preload: true };
    const out = convert({
      name: 'r',
      exposes: [],
      shared: [
        flat('@a/core/http', 'a_core_http.js', extra),
        flat('@a/core/testing', 'a_core_testing.js', { ...extra, requiredVersion: '1.0.0' }),
      ],
      chunks: { 'browser-a': ['chunk-A.js'] },
    });

    expect(out.chunks).toEqual({ 'browser-a': { packages: ['@a/core'], eager: ['chunk-A.js'] } });
  });

  it.each([
    ['has no chunks', { 'browser-rxjs': [] }],
    ['is not listed', {}],
  ])('writes no row for a `preload` record whose bundle %s', (_name, chunks) => {
    const out = convert({
      $version: 'v4',
      name: 'r',
      exposes: [],
      shared: [dense('rxjs', { rxjs: 'rxjs.js' }, { bundle: 'browser-rxjs', preload: true })],
      chunks,
    });

    expect(out.chunks).toBeUndefined();
  });

  // With hashes a page may leave out those of an unused bundle, so the rows must say what was built together.
  describe('with integrity', () => {
    const hashes = (...files: string[]) =>
      Object.fromEntries(files.map(file => [file, `sha384-${file}`]));

    it('writes a row for every bundle', () => {
      const out = convert({
        $version: 'v4',
        name: 'r',
        exposes: [],
        shared: [
          dense('rxjs', { rxjs: 'rxjs.js' }, { bundle: 'b' }),
          dense('@a/core', { '@a/core': 'a_core.js' }, { bundle: 'b' }),
          dense('zone', { zone: 'zone.js' }, { bundle: 'b-zone' }),
          dense('ui', { ui: 'ui.js' }, { bundle: 'b-ui', preload: true }),
        ],
        chunks: { b: ['chunk-2.js', 'chunk-1.js'], 'b-ui': ['chunk-U.js'] },
        integrity: hashes('chunk-1.js', 'chunk-2.js', 'chunk-U.js'),
      });

      expect(out.chunks).toEqual({
        b: { packages: ['@a/core', 'rxjs'], other: ['chunk-1.js', 'chunk-2.js'] },
        'b-zone': { packages: ['zone'] },
        'b-ui': { packages: ['ui'], eager: ['chunk-U.js'] },
      });
    });

    it('lists in `other` only a hashed file that no other list has', () => {
      const out = convert({
        $version: 'v4',
        name: 'r',
        exposes: [{ key: './a', outFileName: 'a.js', chunks: { m: { file: 'chunk-MODULE.js' } } }],
        shared: [
          dense('rxjs', { rxjs: 'rxjs.js' }, { bundle: 'b' }),
          dense('zone', { zone: 'zone.js' }, { bundle: 'c' }),
        ],
        chunks: {
          b: ['chunk-B.js', 'chunk-BC.js', 'chunk-MODULE.js', 'chunk-NOHASH.js'],
          c: ['chunk-BC.js'],
        },
        integrity: hashes('chunk-B.js', 'chunk-BC.js', 'chunk-MODULE.js'),
      });

      expect(out.chunks).toEqual({
        b: { packages: ['rxjs'], other: ['chunk-B.js'] },
        c: { packages: ['zone'] },
      });
    });

    // Core 4 does not say with what these were built, and up to 4.6 mappings were built with the exposed modules.
    it('puts the packages without a bundle in a row that always counts as in use', () => {
      const out = convert({
        name: 'r',
        exposes: [],
        shared: [flat('tslib', 'tslib.js'), flat('@org/ui', 'org_ui.js')],
        integrity: hashes('tslib.js', 'org_ui.js'),
      });

      const packages = out.chunks!['(unknown)']!.packages!;
      expect(packages).toEqual(['(unknown)', '@org/ui', 'tslib']);
      expect(out.shared.map(s => s.packageName)).not.toContain('(unknown)');
    });
  });

  it('lists the chunks of a bundle no record names', () => {
    const out = convert({
      $version: 'v4',
      name: 'r',
      exposes: [],
      shared: [],
      chunks: { 'browser-unused': ['chunk-X.js'] },
    });

    expect(out).toEqual({
      $version: 'v5',
      name: 'r',
      exposes: [],
      shared: [],
      chunkImports: { '@nf-internal/chunk-X': 'chunk-X.js' },
    });
  });

  describe('one record per package', () => {
    // Split records (#134): one package at one tag in two records, here the root's after a secondary's.
    it('merges split records into the record holding the package root', () => {
      const out = convert({
        $version: 'v4',
        name: 'r',
        exposes: [],
        shared: [
          dense('@a/core', { '@a/core/http': 'a_core_http.js' }, { bundle: 'b-http' }),
          dense('tslib', { tslib: 'tslib.js' }),
          dense('@a/core', { '@a/core': 'a_core.js' }, { pool: 'a', bundle: 'b-core' }),
        ],
        chunks: { 'b-http': ['chunk-H.js'], 'b-core': ['chunk-C.js'] },
      });

      expect(out.shared).toEqual([
        dense(
          '@a/core',
          { '@a/core': 'a_core.js', '@a/core/http': 'a_core_http.js' },
          {
            pool: 'a',
          }
        ),
        dense('tslib', { tslib: 'tslib.js' }),
      ]);
    });

    it('keeps a row for the bundle of every record it merges', () => {
      const preload = true;
      const out = convert({
        $version: 'v4',
        name: 'r',
        shared: [
          dense('@a/core', { '@a/core/http': 'a_core_http.js' }, { bundle: 'b-http', preload }),
          dense('@a/core', { '@a/core': 'a_core.js' }, { bundle: 'b-core', preload }),
        ],
        chunks: { 'b-http': ['chunk-H.js'], 'b-core': ['chunk-C.js'] },
      });

      expect(out.shared).toHaveLength(1);
      expect(out.chunks).toEqual({
        'b-http': { packages: ['@a/core'], eager: ['chunk-H.js'] },
        'b-core': { packages: ['@a/core'], eager: ['chunk-C.js'] },
      });
    });

    it('aligns rootless split records to the first', () => {
      const out = convert({
        name: 'r',
        exposes: [],
        shared: [
          dense('@a/core', { '@a/core/http': 'a_core_http.js' }, { pool: 'a' }),
          dense(
            '@a/core',
            { '@a/core/testing': 'a_core_testing.js' },
            { requiredVersion: '1.0.0' }
          ),
        ],
      });

      expect(out.shared).toEqual([
        dense(
          '@a/core',
          { '@a/core/http': 'a_core_http.js', '@a/core/testing': 'a_core_testing.js' },
          { pool: 'a' }
        ),
      ]);
    });

    // native-federation-core#169: flat secondaries stamped with the range's floor beside the installed root.
    it("runs two tags of one package at the root's version", () => {
      const out = convert({
        name: 'r',
        exposes: [],
        shared: [
          flat('@a/common/http', 'a_common_http.js', { version: '17.1.0' }),
          flat('@a/common', 'a_common.js', { version: '17.1.1' }),
        ],
      });

      expect(out.shared).toEqual([
        dense(
          '@a/common',
          { '@a/common': 'a_common.js', '@a/common/http': 'a_common_http.js' },
          { version: '17.1.1' }
        ),
      ]);
    });
  });

  it('does not mutate its input', () => {
    const input = {
      $version: 'v4',
      name: 'r',
      exposes: [{ key: './a', outFileName: 'a.js', chunks: {} }],
      shared: [
        flat('@a/core/http', 'a_core_http.js', { bundle: 'b' }),
        flat('@a/core', 'a_core.js', { bundle: 'b' }),
        dense('rxjs', { rxjs: 'rxjs.js' }, { bundle: 'b', preload: true }),
        dense('rxjs', { 'rxjs/operators': 'rxjs_operators.js' }),
      ],
      chunks: { b: ['chunk-B.js'], 'mapping-or-exposed': ['chunk-M.js'] },
    };
    const before = structuredClone(input);

    convert(input);

    expect(input).toEqual(before);
  });
});

// The recorded fixtures: the files a 4.x host could map (every bundle's chunks, plus a 4.10 module's own
// rows) are exactly the files it names once converted.
describe('convertV4RemoteEntry on the recorded fixtures', () => {
  const FIXTURES = resolve(__dirname, '../../../e2e/fixtures');
  const NAMES = [...Array.from({ length: 11 }, (_, i) => `mfe${i + 1}`), 'legacy/v410'];

  type Recorded = {
    exposes?: { chunks?: Record<string, { file: string }> }[];
    chunks?: Record<string, string[]>;
  };

  it.each(NAMES)('%s: the named files equal the v4 set', name => {
    const recorded = JSON.parse(
      readFileSync(resolve(FIXTURES, `${name}.remoteEntry.json`), 'utf8')
    ) as Recorded;
    const v4Files = new Set([
      ...Object.values(recorded.chunks ?? {}).flat(),
      ...(recorded.exposes ?? []).flatMap(e => Object.values(e.chunks ?? {}).map(c => c.file)),
    ]);

    const out = convert(recorded);
    expect(Object.values(out.chunkImports ?? {}).sort()).toEqual([...v4Files].sort());
  });
});
