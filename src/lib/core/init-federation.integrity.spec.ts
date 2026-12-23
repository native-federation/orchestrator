import { build, mappedIn, openPage, type Build, type Dep } from 'lib/testing/integrity-page';

/**
 * The integrity rows a page gets: one for every script it can fetch, since an `Integrity-Policy` blocks a module
 * without one, and none for the entries of a shared copy no map serves. One case per serving decision.
 */
describe('initFederation (integrity rows)', () => {
  afterEach(() => vi.unstubAllGlobals());

  const dep = (over: Partial<Dep> = {}) => ({ dep: { version: '1.0.0', ...over } });

  type Page = Awaited<ReturnType<typeof openPage>>;
  const expectExact = (page: Page) => {
    expect(page.blocked()).toEqual([]);
    expect(page.needless()).toEqual([]);
  };

  it('hashes a skipped copy whole but for its entries', async () => {
    const page = await openPage([
      build('a', dep({ subs: ['sub'] })),
      build('b', dep({ subs: ['sub'] })),
    ]);

    expectExact(page);
    expect(
      Object.keys(page.rows())
        .filter(url => url.startsWith('http://b/'))
        .sort()
    ).toEqual([
      'http://b/chunk-dep.js',
      'http://b/chunk-x.js',
      'http://b/lazy-x.js',
      'http://b/x.js',
    ]);
    expect(page.rows()).toMatchObject({
      'http://a/dep.js': 'sha384-http://a/dep.js',
      'http://a/dep_sub.js': 'sha384-http://a/dep_sub.js',
    });
  });

  // [what, the remotes, the entries that keep a row, the entries that get none]
  it.each<[string, Build[], string[], string[]]>([
    [
      'singleton: false, every copy in its own scope',
      [build('a', dep({ singleton: false })), build('b', dep({ singleton: false }))],
      ['http://a/dep.js', 'http://b/dep.js'],
      [],
    ],
    [
      'incompatible strict copies, one shared and one scoped',
      [
        build('a', dep({ strict: true, range: '~1.0.0' })),
        build('b', dep({ version: '2.0.0', strict: true, range: '~2.0.0' })),
      ],
      ['http://a/dep.js', 'http://b/dep.js'],
      [],
    ],
    [
      'a named share scope, where the skipped copy is pointed at the shared one',
      [build('a', dep({ shareScope: 'team' })), build('b', dep({ shareScope: 'team' }))],
      ['http://a/dep.js'],
      ['http://b/dep.js'],
    ],
    [
      'the strict share scope, one build per version',
      [
        build('a', dep({ shareScope: 'strict' })),
        build('b', dep({ shareScope: 'strict', version: '1.0.1' })),
        build('c', dep({ shareScope: 'strict' })),
      ],
      ['http://a/dep.js', 'http://b/dep.js'],
      ['http://c/dep.js'],
    ],
  ])('follows the served copies: %s', async (_, remotes, hashed, unhashed) => {
    const page = await openPage(remotes);

    expectExact(page);
    expect(Object.keys(page.rows())).toEqual(expect.arrayContaining(hashed));
    expect(Object.keys(page.rows()).filter(url => unhashed.includes(url))).toEqual([]);
  });

  it("hashes the host's copy and not the one it replaces", async () => {
    const page = await openPage([build('a', dep())], { host: build('host', dep()) });

    expectExact(page);
    expect(page.rows()).toHaveProperty(['http://host/dep.js']);
  });

  // c wins the pool; a and b reject its `common`, so b runs a's build, which the shared mapping doesn't name.
  it.each([undefined, 'team'])(
    'hashes the build that serves a subpool (share scope %s)',
    async shareScope => {
      const pooled = (minor: number) => ({
        core: { version: '1.0.0', pool: 'fw', shareScope },
        common: {
          version: `1.${minor}.0`,
          range: `~1.${minor}.0`,
          strict: true,
          pool: 'fw',
          peers: ['core'],
          shareScope,
        },
      });
      const page = await openPage([
        build('a', pooled(0)),
        build('b', pooled(0)),
        build('c', pooled(1)),
        build('d', pooled(1)),
      ]);

      const { imports, scopes } = page.maps[0]!;
      expect((shareScope ? scopes!['http://d/']! : imports)['common']).toBe('http://c/common.js');
      expect(scopes!['http://b/']!['common']).toBe('http://a/common.js');
      expectExact(page);
    }
  );

  it('hashes an exposed file that is also the entry of a skipped copy', async () => {
    const b = build('b', dep());
    b.entry.exposes.push({ key: './dep', outFileName: 'dep.js' });

    const page = await openPage([build('a', dep()), b]);

    expect(page.maps[0]!.imports['dep']).toBe('http://a/dep.js');
    expect(page.blocked()).toEqual([]);
    expect(page.rows()).toHaveProperty(['http://b/dep.js']);
  });

  it('hashes every preloaded file', async () => {
    const page = await openPage([
      build('a', dep({ preload: true })),
      build('b', dep({ preload: true })),
    ]);
    await vi.waitFor(() => expect(page.preloads).toContain('http://a/chunk-dep.js'));

    expectExact(page);
  });

  it('leaves chunks a build names in chunkImports hashed too', async () => {
    const remotes = ['a', 'b'].map(name => build(name, dep(), { bareChunks: true }));

    expectExact(await openPage(remotes));
  });

  describe('a copy served in part', () => {
    // b declares the secondary entrypoint as a scoped package too, so its file is an entry of both records: the scoped
    // one is served, the shared one is not. The root may import it by relative path, or be imported by it.
    const twoRecords = (): Build => {
      const b = build('b', {
        'dep/sub': { version: '1.0.0', singleton: false },
        dep: { version: '1.0.0', subs: ['sub'] },
      });
      b.entry.shared[0]!.entries = { 'dep/sub': 'dep_sub.js' };
      return b;
    };
    const a = () => build('a', dep({ subs: ['sub'] }));

    it('keeps the rows of all its entries at init', async () => {
      const page = await openPage([a(), twoRecords()]);

      expect(page.maps[0]!.imports['dep']).toBe('http://a/dep.js');
      expect(page.blocked()).toEqual([]);
      expect(page.rows()).toHaveProperty(['http://b/dep_sub.js']);
      expect(page.rows()).toHaveProperty(['http://b/dep.js']);
    });

    it('keeps the rows of all its entries on a runtime load', async () => {
      const b = twoRecords();
      const page = await openPage([a()], { later: [b] });
      await page.load(b);

      expect(page.maps[1]!.imports).not.toHaveProperty('dep');
      expect(page.blocked()).toEqual([]);
      expect(page.maps[1]!.integrity).toHaveProperty(['http://b/dep_sub.js']);
      expect(page.maps[1]!.integrity).toHaveProperty(['http://b/dep.js']);
    });
  });

  describe('runtime loads', () => {
    it.each<[string, Dep, Dep, boolean]>([
      ['a package the page serves', dep().dep, dep().dep, false],
      [
        'a package it cannot share',
        dep({ strict: true, range: '~1.0.0' }).dep,
        dep({ version: '2.0.0', strict: true, range: '~2.0.0' }).dep,
        true,
      ],
      ['a scoped package', dep().dep, dep({ singleton: false }).dep, true],
      ['a package of another share scope', dep().dep, dep({ shareScope: 'team' }).dep, true],
    ])('hashes the entry of %s only when served', async (_, first, second, served) => {
      const b = build('b', { dep: second });
      const page = await openPage([build('a', { dep: first })], { later: [b] });
      await page.load(b);

      expect(page.maps).toHaveLength(2);
      expectExact(page);
      expect('http://b/dep.js' in page.rows()).toBe(served);
    });

    // The override names b's file for c's scope. Its row came with the map that serves it, so the load adds rows for
    // c's own files only; an override onto a copy no map served would leave c blocked.
    it.each(['at init', 'at runtime'])(
      'in a named scope, point at a copy a committed map served, first loaded %s',
      async when => {
        const team = dep({ shareScope: 'team', subs: ['sub'] });
        const [a, b, c] = [build('a', {}), build('b', team), build('c', team)];
        const atInit = when === 'at init';
        const page = await openPage(atInit ? [a, b] : [a], { later: atInit ? [c] : [b, c] });
        if (!atInit) await page.load(b);
        const committed = new Set(page.maps.flatMap(mappedIn));
        const load = page.maps.length;
        await page.load(c);

        const override = page.maps[load]!.scopes!['http://c/']!;
        expect(override).toEqual({
          dep: 'http://b/dep.js',
          'dep/sub': 'http://b/dep_sub.js',
        });
        expect(Object.values(override).filter(url => !committed.has(url))).toEqual([]);
        expect(
          Object.keys(page.maps[load]!.integrity!).filter(url => !url.startsWith('http://c/'))
        ).toEqual([]);
        expectExact(page);
      }
    );
  });

  // Every hash stays stored, so a copy that was skipped before has its hash when a later page serves it.
  it('hashes a copy that a later page serves for the first time', async () => {
    const strict = (version: string) => ({ dep: { version, strict: true, range: `~${version}` } });
    const [a, b] = [build('a', strict('1.0.0')), build('b', strict('1.0.0'))];
    const first = await openPage([a, b]);
    expect(first.rows()).not.toHaveProperty(['http://b/dep.js']);

    const redeployed = build('a', strict('2.0.0'), { deploy: 'v2/' });
    const next = await openPage([redeployed, b], { storageNamespace: first.storageNamespace });

    expectExact(next);
    expect(next.rows()).toHaveProperty(['http://b/dep.js']);
  });
});
