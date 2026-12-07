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

  it('rejects an unknown key on the entry, a record, an exposed module and a chunk row', () => {
    const chunks = { '@nf-internal/chunk-a': { file: 'chunk-a.js', bundle: 'b' } };
    expect(
      checkV5Entry(
        entry({
          chunks: {},
          shared: [record({ outFileName: 'dep-a.js' })],
          exposes: [{ key: './comp', outFileName: 'comp.js', chunks }],
        })
      )
    ).toEqual([
      "entry: unknown key 'chunks'",
      "shared[0] dep-a: unknown key 'outFileName'",
      "exposes[0] ./comp.chunks['@nf-internal/chunk-a']: unknown key 'bundle'",
    ]);
  });

  it('rejects a chunk row marked initial: false, which core 5 leaves out instead', () => {
    const chunks = { '@nf-internal/chunk-a': { file: 'chunk-a.js', initial: false } };
    expect(checkV5Entry(entry({ shared: [record({ chunks })] }))).toEqual([
      "shared[0] dep-a.chunks['@nf-internal/chunk-a']: initial is false",
    ]);
  });

  it('rejects an empty chunk map, which core 5 leaves out instead', () => {
    expect(checkV5Entry(entry({ shared: [record({ chunks: {} })] }))).toEqual([
      'shared[0] dep-a: empty chunks',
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
