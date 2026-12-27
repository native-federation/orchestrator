import type { FederationInfo } from 'lib/core/1.domain';
import { toHashRows } from './hash-rows';

const pkg = (packageName: string, ...files: string[]) => ({
  packageName,
  singleton: true,
  strictVersion: true,
  requiredVersion: '^1.0.0',
  version: '1.0.0',
  entries: Object.fromEntries(files.map((file, i) => [`${packageName}${i ? `/${i}` : ''}`, file])),
});

// Each of `files`, hashed as `#<file>`.
const rowsOf = (entry: Partial<FederationInfo>, files: string[]) =>
  toHashRows({
    exposes: [{ key: './x', outFileName: 'x.js' }],
    shared: [pkg('ui', 'ui.js'), pkg('rx', 'rx.js')],
    ...entry,
    integrity: Object.fromEntries(files.map(file => [file, `#${file}`])),
  });

// The files by the packages they go with; `always` for the ones no unused package can take along.
const grouped = (entry: Partial<FederationInfo>, files: string[]) =>
  Object.fromEntries(
    rowsOf(entry, files).map(({ packages, hashes }) => [
      packages?.join('+') ?? 'always',
      hashes.filter((_, i) => i % 2 === 0),
    ])
  );

describe('toHashRows', () => {
  it('stores each file before its hash', () => {
    expect(rowsOf({ chunks: {} }, ['x.js', 'ui.js'])).toEqual([
      { hashes: ['x.js', '#x.js'] },
      { packages: ['ui'], hashes: ['ui.js', '#ui.js'] },
    ]);
  });

  it("groups a bundle's entries and `other` files by its packages", () => {
    const chunks = { b: { packages: ['ui', 'rx'], other: ['lazy.js'] } };
    expect(grouped({ chunks }, ['x.js', 'ui.js', 'rx.js', 'lazy.js'])).toEqual({
      always: ['x.js'],
      'ui+rx': ['ui.js', 'rx.js', 'lazy.js'],
    });
  });

  it('gives a package in no row one of its own', () => {
    const chunks = { b: { packages: ['ui'], other: ['lazy.js'] } };
    expect(grouped({ chunks }, ['ui.js', 'rx.js', 'lazy.js'])).toEqual({
      ui: ['ui.js', 'lazy.js'],
      rx: ['rx.js'],
    });
  });

  it.each<[string, Partial<FederationInfo>]>([
    ['the entry has no `chunks`', {}],
    // A transform can set either; which packages were built together is then unknown.
    ['`chunks` is null', { chunks: null as never }],
    ['a row is null', { chunks: { b: null as never, c: { packages: ['ui'] } } }],
    ["a row's `packages` is null", { chunks: { b: { packages: null as never } } }],
  ])('always keeps every hash when %s', (_name, entry) => {
    expect(grouped(entry, ['x.js', 'ui.js', 'rx.js'])).toEqual({
      always: ['x.js', 'ui.js', 'rx.js'],
    });
  });

  // A transform can set these too; the file such a list named is then in no list.
  it.each(['eager', 'other', 'exposes'])('reads a null `%s` as an empty list', field => {
    const chunks = { b: { packages: ['ui'], [field]: null } };
    expect(grouped({ chunks }, ['ui.js', 'lazy.js'])).toEqual({
      always: ['lazy.js'],
      ui: ['ui.js'],
    });
  });

  it.each<[string, Partial<FederationInfo>, string]>([
    ['an exposed module', { exposes: [{ key: './u', outFileName: 'ui.js' }] }, 'ui.js'],
    ['an `eager` list', { chunks: { b: { packages: ['ui'], eager: ['ui.js'] } } }, 'ui.js'],
    [
      "another bundle's `eager`",
      { chunks: { b: { packages: ['rx'], eager: ['ui.js'] } } },
      'ui.js',
    ],
    ['an `exposes` list', { chunks: { exposed: { exposes: { './x': ['ui.js'] } } } }, 'ui.js'],
    ['no list at all', { chunks: {} }, 'unlisted.js'],
    ['a row without packages', { chunks: { b: { other: ['lazy.js'] } } }, 'lazy.js'],
    [
      'the entries of two packages built apart',
      { chunks: {}, shared: [pkg('ui', 'same.js'), pkg('rx', 'same.js')] },
      'same.js',
    ],
  ])('always keeps the hash of a file named by %s', (_name, entry, file) => {
    expect(grouped({ chunks: {}, ...entry }, [file])).toEqual({ always: [file] });
  });

  // Core's contract: such a row counts as in use.
  it('always keeps the files of a row naming a package that is not shared', () => {
    const chunks = { b: { packages: ['ui', 'gone'], other: ['lazy.js'] } };
    expect(grouped({ chunks }, ['ui.js', 'rx.js', 'lazy.js'])).toEqual({
      always: ['ui.js', 'lazy.js'],
      rx: ['rx.js'],
    });
  });

  // One record per share scope; both hold files of the one bundle.
  it('reads the entries of every record of a package', () => {
    const shared = [pkg('ui', 'ui-a.js'), { ...pkg('ui', 'ui-b.js'), shareScope: 'b' }];
    expect(grouped({ chunks: {}, shared }, ['ui-a.js', 'ui-b.js'])).toEqual({
      ui: ['ui-a.js', 'ui-b.js'],
    });
  });
});
