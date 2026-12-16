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
    const chunks = { '@nf-internal/chunk-a': { file: 'chunk-a.js', initial: true } };
    expect(
      checkV5Entry(
        entry({
          chunks: {},
          shared: [record({ outFileName: 'dep-a.js' })],
          // The map core wrote before 5.0.0-next.4.
          exposes: [{ key: './comp', outFileName: 'comp.js', chunks }],
        })
      )
    ).toEqual([
      "entry: unknown key 'chunks'",
      "shared[0] dep-a: unknown key 'outFileName'",
      "exposes[0] ./comp: unknown key 'chunks'",
    ]);
  });

  it('accepts eager chunks, relative or bare, beside a lazy bare one', () => {
    const eagerChunks = ['chunk-a.js', 'chunk-b.js'];
    const owners = {
      shared: [record({ eagerChunks })],
      exposes: [{ key: './comp', outFileName: 'comp.js', eagerChunks }],
    };
    const chunkImports = { a: 'chunk-a.js', b: 'chunk-b.js', lazy: 'chunk-l.js' };
    expect(checkV5Entry(entry(owners))).toEqual([]);
    expect(checkV5Entry(entry({ ...owners, chunkImports }))).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['eager chunks that are no list', { a: 'a.js' }, 'eagerChunks is not a list of files'],
    ['an eager chunk that is no file', [1], 'eagerChunks is not a list of files'],
    ['an empty list, which core leaves out', [], 'empty eagerChunks'],
    ['an unsorted list', ['b.js', 'a.js'], 'eagerChunks is not sorted at a.js'],
    ['a file listed twice', ['a.js', 'a.js'], 'eagerChunks is not sorted at a.js'],
    ['a relative chunk in a folder', ['sub/a.js'], 'sub/a.js is in a folder'],
  ])('rejects %s', (_name, eagerChunks, problem) => {
    expect(checkV5Entry(entry({ shared: [record({ eagerChunks })] }))).toEqual([
      `shared[0] dep-a: ${problem}`,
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
    const shared = [record({ eagerChunks: ['a.js'] })];
    expect(checkV5Entry(entry({ shared, chunkImports: { b: 'b.js' } }))).toEqual([
      'shared[0] dep-a: a.js is not in chunkImports',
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
