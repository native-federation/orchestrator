import { checkV5Entry } from './v5-entry';

// A minimal entry core 5 could have written; each row below breaks it in one way.
const record = (o: Record<string, unknown> = {}) => ({
  packageName: 'dep-a',
  version: '1.0.0',
  requiredVersion: '^1.0.0',
  singleton: true,
  strictVersion: false,
  entries: { 'dep-a': 'dep-a.js' },
  ...o,
});
const entry = (o: Record<string, unknown> = {}) => ({
  $version: 'v5',
  name: 'mfe',
  exposes: [{ key: './comp', outFileName: 'comp.js' }],
  shared: [record()],
  ...o,
});

describe('checkV5Entry', () => {
  it('accepts an entry core 5 could have written', () => {
    expect(checkV5Entry(entry())).toEqual([]);
  });

  it('rejects any $version but v5', () => {
    expect(checkV5Entry(entry({ $version: 'v4' }))).toEqual(['$version is v4']);
    expect(checkV5Entry(entry({ $version: undefined }))).toEqual(['$version is undefined']);
  });

  it('rejects an unknown key on the entry, a record and an exposed module', () => {
    expect(
      checkV5Entry(
        entry({
          chunkMap: {},
          shared: [record({ outFileName: 'dep-a.js' })],
          // The list core wrote before 5.0.0-next.6.
          exposes: [{ key: './comp', outFileName: 'comp.js', eagerChunks: ['a.js'] }],
          chunks: { ui: { packages: ['dep-a'], lazy: ['a.js'] } },
        })
      )
    ).toEqual([
      "entry: unknown key 'chunkMap'",
      "shared[0] dep-a: unknown key 'outFileName'",
      "exposes[0] ./comp: unknown key 'eagerChunks'",
      "chunks['ui']: unknown key 'lazy'",
    ]);
  });

  it('accepts eager chunks, relative or bare, beside a lazy bare one', () => {
    const files = ['chunk-a.js', 'chunk-b.js'];
    const chunks = {
      ui: { packages: ['dep-a'], eager: files, other: ['chunk-l.js'] },
      exposed: { exposes: { './comp': files } },
    };
    const chunkImports = { a: 'chunk-a.js', b: 'chunk-b.js', lazy: 'chunk-l.js' };
    expect(checkV5Entry(entry({ chunks }))).toEqual([]);
    expect(checkV5Entry(entry({ chunks, chunkImports }))).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['eager chunks that are no list', { a: 'a.js' }, 'eager is not a list of files'],
    ['an eager chunk that is no file', [1], 'eager is not a list of files'],
    ['an empty list, which core leaves out', [], 'empty eager'],
    ['an unsorted list', ['b.js', 'a.js'], 'eager is not sorted at a.js'],
    ['a file listed twice', ['a.js', 'a.js'], 'eager is not sorted at a.js'],
    ['a relative chunk in a folder', ['sub/a.js'], 'sub/a.js is in a folder'],
  ])('rejects %s', (_name, eager, problem) => {
    expect(checkV5Entry(entry({ chunks: { ui: { packages: ['dep-a'], eager } } }))).toEqual([
      `chunks['ui']: ${problem}`,
    ]);
  });

  it("checks an exposed module's list like a bundle's", () => {
    expect(checkV5Entry(entry({ chunks: { exposed: { exposes: { './comp': [] } } } }))).toEqual([
      "chunks['exposed'] ./comp: empty exposes",
    ]);
  });

  // Core lists a bundle's worker there too, which nothing imports by a bare name.
  it('accepts a file in `other` that a bare build lists no name for', () => {
    const chunks = { ui: { packages: ['dep-a'], other: ['worker.js'] } };
    expect(checkV5Entry(entry({ chunks, chunkImports: { a: 'a.js' } }))).toEqual([]);
  });

  it('rejects an unsorted `other`', () => {
    const chunks = { ui: { packages: ['dep-a'], other: ['b.js', 'a.js'] } };
    expect(checkV5Entry(entry({ chunks }))).toEqual(["chunks['ui']: other is not sorted at a.js"]);
  });

  it('rejects a module the entry does not have', () => {
    const chunks = { exposed: { exposes: { './gone': ['a.js'] } } };
    expect(checkV5Entry(entry({ chunks }))).toEqual([
      "chunks['exposed']: './gone' is not in exposes",
    ]);
  });

  // Core's contract: a row that names a package missing from `shared` counts as in use.
  it('accepts a row that names a package the entry does not share', () => {
    expect(checkV5Entry(entry({ chunks: { ui: { packages: ['dep-a', 'dep-b'] } } }))).toEqual([]);
  });

  it('rejects a bundle without packages, and packages in `exposed`', () => {
    const chunks = { ui: { eager: ['a.js'] }, exposed: { packages: ['dep-a'] } };
    expect(checkV5Entry(entry({ chunks }))).toEqual([
      "chunks['ui']: no packages",
      "chunks['exposed']: has packages",
    ]);
  });

  it.each<[string, unknown, string]>([
    ['no chunk imports at all, which core leaves out', {}, 'empty chunkImports'],
    ['a relative specifier', { './a.js': 'a.js' }, "chunkImports['./a.js'] is not bare"],
    ['a chunk without a file', { a: { file: 'a.js' } }, `chunkImports['a'] is {"file":"a.js"}`],
  ])('rejects %s', (_name, chunkImports, problem) => {
    expect(checkV5Entry(entry({ chunkImports }))).toEqual([problem]);
  });

  it('rejects an eager chunk a bare build lists no name for', () => {
    const chunks = { ui: { packages: ['dep-a'], eager: ['a.js'] } };
    expect(checkV5Entry(entry({ chunks, chunkImports: { b: 'b.js' } }))).toEqual([
      "chunks['ui']: a.js is not in chunkImports",
    ]);
  });

  it('rejects a record without entries', () => {
    expect(checkV5Entry(entry({ shared: [record({ entries: undefined })] }))).toEqual([
      'shared[0] dep-a: no entries',
    ]);
  });

  it('rejects a second record of a package, at any version', () => {
    const second = record({ version: '2.0.0', entries: { 'dep-a/x': 'x.js' } });
    expect(checkV5Entry(entry({ shared: [record(), second] }))).toEqual([
      'shared[1] dep-a: a second record of the package',
    ]);
    expect(checkV5Entry(entry({ shared: [record(), record()] }))).toEqual([
      'shared[1] dep-a: a second record of the package',
    ]);
  });

  // The membership e2e "keeps the same package in two share scopes apart" ships one record per scope.
  it('accepts one record of a package per share scope', () => {
    const scoped = record({ shareScope: 'b' });
    expect(checkV5Entry(entry({ shared: [record(), scoped] }))).toEqual([]);
  });
});
