import { build, openPage, type Dep } from 'lib/testing/integrity-page';

// One case per serving decision; `openPage` and `load` check every row of every map.
describe('initFederation (integrity rows)', () => {
  afterEach(() => vi.unstubAllGlobals());

  const dep = (over: Partial<Dep> = {}) => ({ dep: { version: '1.0.0', ...over } });
  const strict = (version: string) =>
    dep({ version, strictVersion: true, requiredVersion: `~${version}` });

  it('drops only the entries of a skipped copy', async () => {
    const { maps } = await openPage([
      build('a', dep({ subs: ['sub'] })),
      build('b', dep({ subs: ['sub'] })),
    ]);
    const rows = Object.keys(maps[0]!.integrity!).filter(url => url.startsWith('http://b/'));
    expect(rows.sort()).toEqual(
      ['chunk-dep.js', 'chunk-x.js', 'lazy.js', 'x.js'].map(f => `http://b/${f}`)
    );
  });

  it.each([
    ['scoped copies', [dep({ singleton: false }), dep({ singleton: false })], ['a', 'b']],
    ['incompatible strict copies', [strict('1.0.0'), strict('2.0.0')], ['a', 'b']],
    ['a named share scope', [dep({ shareScope: 'team' }), dep({ shareScope: 'team' })], ['a']],
    [
      'the strict share scope',
      [
        dep({ shareScope: 'strict' }),
        dep({ shareScope: 'strict', version: '1.0.1' }),
        dep({ shareScope: 'strict' }),
      ],
      ['a', 'b'],
    ],
  ])('hashes the entries served by %s', async (_, deps, served) => {
    const names = ['a', 'b', 'c'];
    const { maps } = await openPage(deps.map((d, i) => build(names[i]!, d)));
    expect(names.filter(name => `http://${name}/dep.js` in maps[0]!.integrity!)).toEqual(served);
  });

  it("hashes the host's copy", async () => {
    const { maps } = await openPage([build('a', dep())], { host: build('host', dep()) });
    expect(maps[0]!.integrity).toHaveProperty(['http://host/dep.js']);
  });

  it.each([undefined, 'team'])(
    'hashes the build that serves a subpool (share scope %s)',
    async shareScope => {
      const pooled = (minor: number) => ({
        core: { version: '1.0.0', pool: 'fw', shareScope },
        common: { ...strict(`1.${minor}.0`).dep, pool: 'fw', shareScope },
      });
      const { maps } = await openPage(
        [0, 0, 1, 1].map((minor, i) => build('abcd'[i]!, pooled(minor)))
      );
      expect(maps[0]!.scopes!['http://b/']!['common']).toBe('http://a/common.js');
    }
  );

  it('hashes an exposed file that is also the entry of a skipped copy', async () => {
    const b = build('b', dep());
    b.exposes.push({ key: './dep', outFileName: 'dep.js' });
    const { maps } = await openPage([build('a', dep()), b]);
    expect(maps[0]!.integrity).toHaveProperty(['http://b/dep.js']);
  });

  // b's scoped `dep/sub` is also an entry of its skipped `dep`: that copy is served in part.
  it('keeps every entry of a copy served in part, at init and at runtime', async () => {
    const b = build('b', {
      'dep/sub': { version: '1.0.0', singleton: false },
      ...dep({ subs: ['sub'] }),
    });
    const a = build('a', dep({ subs: ['sub'] }));
    const { maps } = await openPage([a, b]);
    expect(maps[0]!.integrity).toHaveProperty(['http://b/dep.js']);
    const page = await openPage([a], { later: [b] });
    expect((await page.load(b)).integrity).toHaveProperty(['http://b/dep.js']);
  });

  it('gives an override target no row of its own on a runtime load', async () => {
    const [b, c] = ['b', 'c'].map(name => build(name, dep({ shareScope: 'team' })));
    const page = await openPage([build('a', {}), b!], { later: [c!] });
    expect((await page.load(c!)).scopes).toEqual({ 'http://c/': { dep: 'http://b/dep.js' } });
  });

  it('hashes a copy that a later page serves for the first time', async () => {
    const b = build('b', strict('1.0.0'));
    const { storageNamespace } = await openPage([build('a', strict('1.0.0')), b]);
    const { maps } = await openPage([build('a', strict('2.0.0'), 'v2/'), b], { storageNamespace });
    expect(maps[0]!.integrity).toHaveProperty(['http://b/dep.js']);
  });
});
