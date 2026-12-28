import type { DenseSharedInfo, ImportMap, RemoteEntry } from 'lib/core/1.domain';
import { portfolio } from 'lib/testing/pooling/portfolio';
import { pageTears, type ImportsOf } from 'lib/testing/pooling/page-graph';
import { npmPackageOf, packageOfIn } from 'lib/core/1.domain/externals/specifier';

/**
 * Libraries a build declares with `.package()` publish as records of their own (`@s/c/t`, `@s/c/u`) and are
 * packages of their own, through init, pooling, a runtime load and the next page. Every page runs the
 * portfolio's no-tear oracle, which groups by what each build bundled, not by the rule under test.
 */

let storage = 0;

const url = (remote: string) => `http://${remote}/`;
const file = (s: string) => `${s.replace(/^@/, '').replace(/\//g, '_')}.js`;

// One library as a build that declares it publishes it, or (`npm`) in the record a build that declares nothing
// names by its npm package. `strict` pins that version with a strict `~` range.
const lib = (
  name: string,
  o: { with?: string[]; pool?: string; npm?: boolean; version?: string; strict?: string } = {}
): DenseSharedInfo => ({
  packageName: o.npm ? npmPackageOf(name) : name,
  version: o.strict ?? o.version ?? '1.0.0',
  requiredVersion: o.strict ? `~${o.strict}` : '^1.0.0',
  singleton: true,
  strictVersion: o.strict !== undefined,
  ...(o.pool ? { pool: o.pool } : {}),
  entries: Object.fromEntries([name, ...(o.with ?? [])].map(s => [s, file(s)])),
});

const entry = (name: string, ...shared: DenseSharedInfo[]): RemoteEntry => ({
  $version: 'v5',
  name,
  url: `${url(name)}remoteEntry.json`,
  remoteEntryUrl: `${url(name)}remoteEntry.json`,
  exposes: [],
  shared,
});

const fresh = (hosts: string[] = [], assertNoTear = true) =>
  portfolio(
    {},
    { storage: `nf-declared-packages-${storage++}`, realRepositories: true, hosts, assertNoTear }
  );

const at = (remote: string, specifier: string) => `${url(remote)}${file(specifier)}`;
const scopeOf = (map: ImportMap, remote: string) => map.scopes?.[url(remote)] ?? {};

describe('dense libraries deeper than an npm name', () => {
  // The shell imports `@s/c/t` only. Under the npm-name rule `@s/c` is one package the shell serves without
  // `@s/c/u`, so mfe runs both libraries from its own build.
  const shell = () => entry('shell', lib('@s/c/t'));
  const mfe = (declared = true) =>
    declared
      ? entry('mfe', lib('@s/c/t'), lib('@s/c/u'))
      : entry('mfe', lib('@s/c/t', { npm: true, with: ['@s/c/u'] }));

  it('serves a library the shell does not import without scoping the one it does', async () => {
    const p = fresh(['shell']);
    const map = await p.runInit([shell(), mfe()]);

    expect(map.imports['@s/c/t']).toBe(at('shell', '@s/c/t'));
    expect(map.imports['@s/c/u']).toBe(at('mfe', '@s/c/u'));
    expect(scopeOf(map, 'mfe')).toEqual({});

    p.reload();
    expect(await p.runInit([shell(), mfe()])).toEqual(map);
  });

  it('keeps the npm-name grouping for a build that declares nothing', async () => {
    const map = await fresh(['shell']).runInit([shell(), mfe(false)]);

    expect(map.imports['@s/c/u']).toBeUndefined();
    expect(scopeOf(map, 'mfe')).toEqual({
      '@s/c/t': at('mfe', '@s/c/t'),
      '@s/c/u': at('mfe', '@s/c/u'),
    });
  });

  it("extends a pool label to the library it is on, not to the library's npm name", async () => {
    const p = fresh(['shell']);
    const labelled = (name: string, ...shared: DenseSharedInfo[]) =>
      entry(name, lib('@s/fw', { pool: 'ui' }), ...shared);
    const map = await p.runInit([
      labelled('shell', lib('@s/c/t', { pool: 'ui' })),
      labelled('mfe', lib('@s/c/t', { pool: 'ui' }), lib('@s/c/u')),
    ]);

    expect(p.record('@s/c/t').poolName).toBe('ui');
    expect(p.record('@s/c/u').poolName).toBeUndefined();
    expect(map.imports['@s/c/u']).toBe(at('mfe', '@s/c/u'));
    expect(scopeOf(map, 'mfe')).toEqual({});

    // A load the gate serves itself.
    await p.runDynamic(
      entry('late', lib('@s/fw', { pool: 'ui', strict: '2.0.0' }), lib('@s/c/t', { pool: 'ui' }))
    );
    expect(p.islands('ui')).toEqual({ late: 'incompatible' });
  });

  it('publishes a pooled library the winner lacks beside another library under its npm name', async () => {
    // mfe ships `@s/c/u` at another version than `@s/c/t`: two libraries, not one package at two tags.
    const p = fresh(['shell']);
    const map = await p.runInit([
      entry('shell', lib('@s/fw', { pool: 'ui' }), lib('@s/c/t', { pool: 'ui' })),
      entry(
        'mfe',
        lib('@s/fw', { pool: 'ui' }),
        lib('@s/c/t', { pool: 'ui' }),
        lib('@s/c/u', { pool: 'ui', version: '1.2.0' })
      ),
    ]);

    expect(p.islands('ui')).toEqual({});
    expect(map.imports['@s/c/u']).toBe(at('mfe', '@s/c/u'));
    expect(scopeOf(map, 'mfe')).toEqual({});
  });

  it('lets a load take a pooled library the map does not serve beside one it does', async () => {
    const p = fresh(['shell']);
    const pooled = (name: string, ...libs: string[]) =>
      entry(name, ...libs.map(l => lib(l, { pool: 'ui' })));
    await p.runInit([pooled('shell', '@s/fw', '@s/c/t'), pooled('mfe', '@s/fw', '@s/c/t')]);
    const { merged } = await p.runDynamic(pooled('late', '@s/fw', '@s/c/t', '@s/c/u'));

    expect(p.islands('ui')).toEqual({});
    expect(merged.imports['@s/c/u']).toBe(at('late', '@s/c/u'));
    expect(scopeOf(merged, 'late')).toEqual({ '@s/c/u': at('late', '@s/c/u') });
  });

  it('serves a pooled load itself when it ships an entrypoint of a library the map serves only in part', async () => {
    // late ships `@s/c/t/x` alone: the map serves `@s/c/t` from the shell, so taking x from late's own build
    // beside the shell's root would split the library. Its npm name `@s/c` must not decide that gap.
    const p = fresh(['shell']);
    const pooled = (name: string, ...shared: DenseSharedInfo[]) =>
      entry(name, lib('@s/fw', { pool: 'ui' }), ...shared);
    await p.runInit([pooled('shell', lib('@s/c/t', { pool: 'ui' }))]);
    await p.runDynamic(
      pooled('late', {
        ...lib('@s/c/t', { pool: 'ui' }),
        entries: { '@s/c/t/x': file('@s/c/t/x') },
      })
    );

    expect(p.islands('ui')).toEqual({ late: 'uncovered' });
  });

  it('opens a library the map does not serve on a load, following the shell for the one it does', async () => {
    const p = fresh(['shell']);
    await p.runInit([shell()]);
    const { actions, merged } = await p.runDynamic(mfe());

    expect(actions['@s/c/t']!.action).toBe('skip');
    expect(actions['@s/c/u']!.action).toBe('share');
    expect(merged.imports['@s/c/u']).toBe(at('mfe', '@s/c/u'));
    expect(scopeOf(merged, 'mfe')).toEqual({ '@s/c/u': at('mfe', '@s/c/u') });
  });

  it('runs an older build that bundles both libraries from its own build over a page that serves them apart', async () => {
    const p = fresh(['shell']);
    const committed = await p.runInit([shell(), mfe()]);
    const old = entry('old', lib('@s/c', { with: ['@s/c/t', '@s/c/u'] }));
    const { actions, importMap } = await p.runDynamic(old);

    // The committed map serves `@s/c/t` and `@s/c/u` from two builds; old's one bundle cannot follow both.
    expect(actions['@s/c']!.action).toBe('scope');
    expect(importMap.imports).toEqual({});
    expect(scopeOf(importMap, 'old')).toEqual({
      '@s/c': at('old', '@s/c'),
      '@s/c/t': at('old', '@s/c/t'),
      '@s/c/u': at('old', '@s/c/u'),
    });

    // The next page groups `@s/c` by the npm name, as 4.8.0 did.
    p.reload();
    const next = await p.runInit([shell(), mfe(), old]);
    expect(next).not.toEqual(committed);
    expect(next.imports['@s/c/t']).toBe(at('shell', '@s/c/t'));
    expect(next.imports['@s/c/u']).toBeUndefined();
  });
});

describe('dense records that share a specifier', () => {
  const T = '@s/c/t';
  const SORT = '@s/c/t/sort';
  const U = '@s/c/u';
  const Y = '@s/c/u/y';

  // What a library's files import, as real code does: the library it is nested in, and the npm root. Only where
  // the build ships that import, so a generated file never imports what its own build lacks. The portfolio's
  // tag-based oracle cannot see a cross-package import; `pageTears` follows these edges from where each file
  // lives, so a nested library served apart from the one it imports shows as two instances.
  const NESTED: Record<string, string> = { [SORT]: T, [`${SORT}/x`]: SORT, [Y]: U, [T]: '@s/c' };
  const importsIn =
    (entries: RemoteEntry[], edges: Record<string, string>): ImportsOf =>
    (build, specifier) => {
      const up = edges[specifier];
      const ships = entries.find(e => e.name === build)?.shared.some(i => up! in i.entries);
      return up !== undefined && ships ? [up] : [];
    };

  // The page at init, and the page where the last remote loads at runtime over the others' init. Both must run
  // every library once per remote.
  async function pages(
    entries: RemoteEntry[],
    o: { edges?: Record<string, string>; assertNoTear?: boolean } = {}
  ) {
    const importsOf = importsIn(entries, o.edges ?? NESTED);
    const tears = (importMap: ImportMap) =>
      pageTears({ importMap, entries, hosts: ['shell'], importsOf });

    const p = fresh(['shell'], o.assertNoTear);
    const init = await p.runInit(entries);
    expect(tears(init)).toEqual([]);

    const q = fresh(['shell'], o.assertNoTear);
    await q.runInit(entries.slice(0, -1));
    const load = await q.runDynamic(entries.at(-1)!);
    expect(tears(load.merged)).toEqual([]);

    const packageOf = packageOfIn(p.stored());
    const packages = (...specifiers: string[]) =>
      Object.fromEntries(specifiers.map(s => [s, packageOf(s)]));
    return { p, loaded: q, init, load, packages };
  }

  it('serves nested libraries declared apart as packages of their own', async () => {
    // Declared apart, `t` and `t/sort` are two dense records, so two packages, as `u` and `u/y` are.
    const { init, load, packages } = await pages([
      entry('shell', lib(T), lib(SORT)),
      entry('mfe', lib(T), lib(SORT), lib(U), lib(Y)),
    ]);

    expect(packages(T, SORT, U, Y)).toEqual({ [T]: T, [SORT]: SORT, [U]: U, [Y]: Y });
    expect(init.imports).toEqual({
      [T]: at('shell', T),
      [SORT]: at('shell', SORT),
      [U]: at('mfe', U),
      [Y]: at('mfe', Y),
    });
    expect(init.scopes ?? {}).toEqual({});

    expect(load.actions[T]!.action).toBe('skip');
    expect(load.actions[SORT]!.action).toBe('skip');
    expect(load.actions[U]!.action).toBe('share');
    expect(load.merged.scopes).toEqual({ [url('mfe')]: { [U]: at('mfe', U), [Y]: at('mfe', Y) } });
  });

  it('merges a record that lists another library with that library, however the other build keys it', async () => {
    // The shell's `.package()` (or wildcard) record lists `t/sort`; mfe keys it apart. One package, named `t`.
    const { init, load, packages } = await pages([
      entry('shell', lib(T, { with: [SORT] })),
      entry('mfe', lib(T), lib(SORT), lib(U)),
    ]);

    expect(packages(T, SORT, U)).toEqual({ [T]: T, [SORT]: T, [U]: U });
    expect(init.imports).toEqual({
      [T]: at('shell', T),
      [SORT]: at('shell', SORT),
      [U]: at('mfe', U),
    });
    expect(init.scopes ?? {}).toEqual({});
    expect(load.merged.scopes).toEqual({ [url('mfe')]: { [U]: at('mfe', U) } });
  });

  it('keeps a family a build migrates to `.package()` together over builds that still key it apart', async () => {
    const { init, load, packages } = await pages([
      entry('shell', lib(T), lib(SORT)),
      entry('mfe2', lib(U)),
      entry('mfe', lib(T, { with: [SORT] })),
    ]);

    expect(packages(T, SORT, U)).toEqual({ [T]: T, [SORT]: T, [U]: U });
    expect(init.imports).toEqual({
      [T]: at('shell', T),
      [SORT]: at('shell', SORT),
      [U]: at('mfe2', U),
    });
    expect(init.scopes ?? {}).toEqual({});
    expect(load.actions[T]!.action).toBe('skip');
    expect(load.merged.scopes ?? {}).toEqual({});
  });

  it('merges through a library two records share, down to the one nested deepest', async () => {
    // The shell's `t` record lists `t/sort`; mfe's `t/sort` record lists `t/sort/x`. The shell's build lacks x, so
    // mfe runs its part of the family from its own build, over the shell's `t`.
    const X = `${SORT}/x`;
    const { init, load, packages } = await pages([
      entry('shell', lib(T, { with: [SORT] })),
      entry('mfe', lib(SORT, { with: [X] })),
    ]);

    expect(packages(T, SORT, X)).toEqual({ [T]: T, [SORT]: T, [X]: T });
    expect(init.imports).toEqual({ [T]: at('shell', T), [SORT]: at('shell', SORT) });
    expect(scopeOf(init, 'mfe')).toEqual({ [SORT]: at('mfe', SORT), [X]: at('mfe', X) });
    expect(load.actions[SORT]!.action).toBe('scope');
    expect(scopeOf(load.merged, 'mfe')).toEqual({ [SORT]: at('mfe', SORT), [X]: at('mfe', X) });
  });

  it('merges a family a build that declares nothing ships into its npm name', async () => {
    // Its record is named by the npm package, so the library it lists joins that.
    const { init, load, packages } = await pages([
      entry('shell', lib(T, { npm: true })),
      entry('mfe', lib(T, { with: [SORT] }), lib(U)),
    ]);

    expect(packages(T, SORT, U)).toEqual({ [T]: '@s/c', [SORT]: '@s/c', [U]: U });
    expect(init.imports[T]).toBe(at('shell', T));
    expect(scopeOf(init, 'mfe')).toMatchObject({ [T]: at('mfe', T), [SORT]: at('mfe', SORT) });
    expect(scopeOf(load.merged, 'mfe')).toMatchObject({
      [T]: at('mfe', T),
      [SORT]: at('mfe', SORT),
    });
  });

  it('merges a family into an undeclared dense record at npm depth that lists one of it', async () => {
    const { init, load, packages } = await pages([
      entry('shell', lib('@s/c', { with: [T] })),
      entry('mfe', lib(T, { with: [SORT] }), lib(U)),
    ]);

    expect(packages('@s/c', T, SORT, U)).toEqual({
      '@s/c': '@s/c',
      [T]: '@s/c',
      [SORT]: '@s/c',
      [U]: U,
    });
    expect(init.imports).toMatchObject({ '@s/c': at('shell', '@s/c'), [T]: at('shell', T) });
    expect(scopeOf(init, 'mfe')).toMatchObject({ [T]: at('mfe', T), [SORT]: at('mfe', SORT) });
    expect(scopeOf(load.merged, 'mfe')).toMatchObject({
      [T]: at('mfe', T),
      [SORT]: at('mfe', SORT),
    });
  });

  it('lets a build whose records sit at two tags follow the serving build like any other', async () => {
    // mfe keys `t` and `t/sort` apart at two versions: two packages that only the shell's one record merges into
    // one, which mfe then ships at two tags. The host serves both, so mfe's loose copies follow the shell's 1.0.0,
    // at init and on a load alike.
    const { init, load, packages } = await pages([
      entry('shell', lib(T, { with: [SORT] })),
      entry('mfe', lib(T), lib(SORT, { version: '2.0.0' })),
    ]);

    expect(packages(T, SORT)).toEqual({ [T]: T, [SORT]: T });
    expect(init.imports).toMatchObject({ [T]: at('shell', T), [SORT]: at('shell', SORT) });
    expect(scopeOf(init, 'mfe')).toEqual({});
    expect(load.actions[T]!.action).toBe('skip');
    expect(load.actions[SORT]!.action).toBe('skip');
    expect(load.merged.scopes ?? {}).toEqual({});
  });

  it('keeps a host that a merge places at two tags out of the serving candidates too', async () => {
    // The shell keys `t` and `t/sort` apart at two versions and mfe's one record merges them: the host ships the
    // package at 2.0.0 and 1.0.0. As a candidate it shared one tag and left its `t/sort` at the other mapped
    // nowhere; excluded, it runs the package from its own build. The host held the only root share row, so no
    // build serves the package and mfe runs its own too.
    // The portfolio's tag-based oracle reads the shell's own two tags as a split; `pages` still asserts no tear.
    const { init } = await pages(
      [
        entry('shell', lib(T, { version: '2.0.0' }), lib(SORT)),
        entry('mfe', lib(T, { with: [SORT] })),
      ],
      { assertNoTear: false }
    );

    expect(init.imports).toEqual({});
    expect(scopeOf(init, 'shell')).toEqual({ [T]: at('shell', T), [SORT]: at('shell', SORT) });
    expect(scopeOf(init, 'mfe')).toEqual({ [T]: at('mfe', T), [SORT]: at('mfe', SORT) });
  });

  it('lets a build at two tags follow a serving build that is not the host', async () => {
    // As the follow case above, without a host: other's one record merges mfe's `t` and `t/sort`, and other
    // serves the package; mfe's loose copies follow it.
    const { init, load } = await pages([
      entry('other', lib(T, { with: [SORT] })),
      entry('mfe', lib(T), lib(SORT, { version: '2.0.0' })),
    ]);

    expect(init.imports).toMatchObject({ [T]: at('other', T), [SORT]: at('other', SORT) });
    expect(scopeOf(init, 'mfe')).toEqual({});
    expect(load.actions[T]!.action).toBe('skip');
    expect(load.actions[SORT]!.action).toBe('skip');
  });

  it('keeps a build that a merge places at two tags out of the serving candidates', async () => {
    // As above, but no host: mfe's two packages merge through other's record into one that mfe ships at 2.0.0 and
    // 1.0.0. The election shares 2.0.0, which only mfe ships, and mfe has no one tag to serve: no build serves the
    // package, so each runs its own. Elected anyway, mfe's 2.0.0 `t` left its 1.0.0 `t/sort` mapped nowhere.
    // The portfolio's tag-based oracle reads mfe's own two tags as a split; `pages` still asserts no tear.
    const { init, load, packages } = await pages(
      [
        entry('mfe', lib(T, { version: '2.0.0' }), lib(SORT)),
        entry('other', lib(T, { with: [SORT] })),
      ],
      { assertNoTear: false }
    );

    expect(packages(T, SORT)).toEqual({ [T]: T, [SORT]: T });
    expect(init.imports).toEqual({});
    expect(scopeOf(init, 'mfe')).toEqual({ [T]: at('mfe', T), [SORT]: at('mfe', SORT) });
    expect(scopeOf(init, 'other')).toEqual({ [T]: at('other', T), [SORT]: at('other', SORT) });
    // The load reads mfe's committed two packages apart, so other's merged copy follows them.
    expect(load.actions[T]!.action).toBe('skip');
    expect(load.merged.scopes ?? {}).toEqual({});
  });

  it('scopes a load whose record merges libraries the map serves from two builds, then merges them', async () => {
    const shell = entry('shell', lib(T));
    const mfe1 = entry('mfe1', lib(SORT));
    const mfe2 = entry('mfe2', lib(T, { with: [SORT] }));
    const { p, load } = await pages([shell, mfe1, mfe2]);

    // The committed map serves `t` from the shell and `t/sort` from mfe1; mfe2's one record cannot follow both.
    expect(load.committed.imports).toEqual({ [T]: at('shell', T), [SORT]: at('mfe1', SORT) });
    expect(load.actions[T]!.action).toBe('scope');
    expect(scopeOf(load.merged, 'mfe2')).toEqual({ [T]: at('mfe2', T), [SORT]: at('mfe2', SORT) });

    // The next page serves the merged package from the shell, which lacks `t/sort`: mfe1 and mfe2 run it themselves.
    p.reload();
    const next = await p.runInit([shell, mfe1, mfe2]);
    expect(next.imports).toEqual({ [T]: at('shell', T) });
    expect(scopeOf(next, 'mfe1')).toEqual({ [SORT]: at('mfe1', SORT) });
    expect(scopeOf(next, 'mfe2')).toEqual({ [T]: at('mfe2', T), [SORT]: at('mfe2', SORT) });
  });

  // A pooled scope where the shell serves `t` and mfe serves `u`, and a build that declares nothing loads both.
  // Its record merges them into `@s/c`, so the map serves late's one package from two builds.
  const pooledLoad = (
    late: DenseSharedInfo[],
    mfe: { version?: string } = {},
    assertNoTear = true
  ) => {
    const pooled = (name: string, ...shared: DenseSharedInfo[]) =>
      entry(name, lib('@s/fw', { pool: 'ui' }), ...shared);
    return pages(
      [
        pooled('shell', lib(T, { pool: 'ui' })),
        pooled('mfe', lib(U, { pool: 'ui', ...mfe })),
        pooled('late', ...late),
      ],
      { assertNoTear }
    );
  };

  it('serves a pooled load itself when the map serves the libraries it merges from two builds', async () => {
    // Every tag agrees, but no build shipped `t` and `u` together: following the map would tear late's `@s/c`.
    const { loaded, load } = await pooledLoad([lib(T, { pool: 'ui', npm: true, with: [U] })]);

    expect(load.actions['@s/c']!.action).toBe('scope');
    // No committed build binds anything elsewhere, so this is a combination no build shipped, not a conflict.
    expect(loaded.islands('ui')).toEqual({ late: 'uncovered' });
    expect(scopeOf(load.merged, 'late')).toMatchObject({ [T]: at('late', T), [U]: at('late', U) });
  });

  it('serves a pooled load itself when the libraries it merges sit at two tags on the map (control)', async () => {
    // A control beside the case above: the tags already disagree, so the gate refused this load before it
    // checked which builds serve a merged package. A build that declares nothing ships its npm package at one
    // tag, here the shell's. The tag oracle is off: once late's record merges `t` and `u`, it reads mfe's committed `u@1.2.0`
    // beside the shell's `t@1.0.0` as one package at two tags, a page the load cannot change and the next init
    // regroups. `pageTears` still checks the files.
    const { load } = await pooledLoad(
      [lib(T, { pool: 'ui', npm: true, with: [U] })],
      { version: '1.2.0' },
      false
    );

    expect(load.actions['@s/c']!.action).toBe('scope');
  });

  it('lets a pooled load that declares the libraries apart follow the map for both', async () => {
    const { load } = await pooledLoad([lib(T, { pool: 'ui' }), lib(U, { pool: 'ui' })]);

    expect(load.actions[T]!.action).toBe('skip');
    expect(load.actions[U]!.action).toBe('skip');
    expect(load.merged.scopes ?? {}).toEqual({});
  });

  describe('a load that merges pooled libraries the map serves apart, on a strict page', () => {
    // A strict page never re-elects its pools after a load, so the next init must keep serving each library from
    // the build it has: a serving build picked for the merged package publishes nothing for the other library.
    const ROOT = '@s/c';
    const T = '@s/c/t';
    const root = lib(ROOT, { pool: 'ui' });
    const t = lib(T, { pool: 'ui' });
    const both = lib(ROOT, { pool: 'ui', with: [T] });
    const strictPage = (hosts: string[] = []) =>
      portfolio(
        {},
        {
          storage: `nf-declared-packages-${storage++}`,
          realRepositories: true,
          hosts,
          strict: true,
        }
      );

    it('keeps the next page on the map the load left', async () => {
      const p = strictPage(['shell']);
      const entries = [entry('shell', root), entry('mfe', t)];
      await p.runInit(entries);
      const late = entry('late', both);
      const { merged } = await p.runDynamic(late);

      p.reload();
      const next = await p.runInit([...entries, late]);

      expect(next).toEqual(merged);
      expect(next.imports).toEqual({ [ROOT]: at('shell', ROOT), [T]: at('mfe', T) });
      expect(scopeOf(next, 'late')).toEqual({ [ROOT]: at('late', ROOT), [T]: at('late', T) });
      expect(p.record(T).servingBuild).toBe('mfe');
    });

    it('keeps it when an earlier load opened one of them', async () => {
      const p = strictPage();
      const entries = [entry('mfe', root, lib('@s/fw', { pool: 'ui' }))];
      await p.runInit(entries);
      // `opens` brings the secondary: the root's build is what a fresh pick takes, so it would hide a lost one.
      const loads = [entry('opens', t), entry('merges', both)];
      await p.runDynamic(loads[0]!);
      const { merged } = await p.runDynamic(loads[1]!);

      p.reload();
      const next = await p.runInit([...entries, ...loads]);

      // The next page has `t` in its first map, so only the page of the load needs a row for its opener.
      const { [url('opens')]: opener, ...scopes } = merged.scopes!;
      expect(opener).toEqual({ [T]: at('opens', T) });
      expect(next).toEqual({ ...merged, scopes });
      expect(next.imports[ROOT]).toBe(at('mfe', ROOT));
      expect(next.imports[T]).toBe(at('opens', T));
    });

    // No share row holds the shell's `u` after the load, but the page still runs it.
    it('keeps a build that serves an entrypoint without a share row', async () => {
      const U = '@s/c/u';
      const u = lib(U, { pool: 'ui' });
      const p = strictPage(['shell']);
      const entries = [entry('shell', lib(T, { pool: 'ui', with: [U] })), entry('mfe', root, u)];
      await p.runInit(entries);
      const late = entry('late', both, u);
      const { merged } = await p.runDynamic(late);

      p.reload();
      const next = await p.runInit([...entries, late]);

      expect(next).toEqual(merged);
      expect(next.imports[T]).toBe(at('shell', T));
      expect(next.imports[U]).toBe(at('shell', U));
    });
  });

  // mfe declares `t` at 2.0.0 and `t/sort` at 1.0.0 apart, both in pool `ui`; other's record merges them, so mfe
  // ships one pooled package at two tags. The shell wins the pool without shipping it, so the extension decides
  // it from the offers, where mfe's build counts as one copy at the tag of its first record, 2.0.0. These rows pin
  // what that gives; `pages` checks every file against tears. The tag oracle is off: it reads mfe's own two tags
  // as a split.
  describe('a pooled package that a merge places at two tags in one build', () => {
    const run = (other: DenseSharedInfo) => {
      const pooled = (name: string, ...shared: DenseSharedInfo[]) =>
        entry(name, lib('@s/fw', { pool: 'ui' }), ...shared);
      return pages(
        [
          pooled('shell'),
          pooled('mfe', lib(T, { pool: 'ui', version: '2.0.0' }), lib(SORT, { pool: 'ui' })),
          pooled('other', other),
        ],
        { assertNoTear: false }
      );
    };
    const own = (remote: string, ...specifiers: string[]) =>
      Object.fromEntries(specifiers.map(s => [s, at(remote, s)]));

    it("publishes a covering offer at mfe's first tag, and mfe runs its own build", async () => {
      const { p, init, load } = await run(lib(T, { pool: 'ui', version: '2.0.0', with: [SORT] }));

      expect(init.imports).toEqual({ '@s/fw': at('shell', '@s/fw'), ...own('other', T, SORT) });
      expect(scopeOf(init, 'mfe')).toEqual(own('mfe', '@s/fw', T, SORT));
      expect(p.islands('ui')).toEqual({ mfe: 'incompatible' });
      expect(load.actions[T]!.action).toBe('skip');
    });

    it('publishes nothing for offers at two tags, and the offerers share a subpool', async () => {
      // other's covering offer is at 1.0.0, mfe's copy at 2.0.0.
      const { p, init, load } = await run(lib(T, { pool: 'ui', with: [SORT] }));

      expect(init.imports).toEqual({ '@s/fw': at('shell', '@s/fw') });
      expect(scopeOf(init, 'mfe')).toEqual(own('other', '@s/fw', T, SORT));
      expect(scopeOf(init, 'other')).toEqual(own('other', '@s/fw', T, SORT));
      expect(p.islands('ui')).toEqual({ mfe: 'subpool other', other: 'subpool other' });
      expect(load.actions[T]!.action).toBe('scope');
    });

    it("runs a subpool on mfe's build when no other offer covers it, `t/sort` at its own 1.0.0", async () => {
      // other's record is named `t` but lists only `t/sort`: mfe's copy covers it.
      const { p, init, load } = await run({
        ...lib(T, { pool: 'ui', version: '2.0.0' }),
        entries: { [SORT]: file(SORT) },
      });

      expect(init.imports).toEqual({ '@s/fw': at('shell', '@s/fw') });
      expect(scopeOf(init, 'mfe')).toEqual(own('mfe', '@s/fw', T, SORT));
      expect(scopeOf(init, 'other')).toEqual(own('mfe', '@s/fw', SORT));
      expect(p.islands('ui')).toEqual({ mfe: 'subpool mfe', other: 'subpool mfe' });
      expect(load.actions[T]!.action).toBe('skip');
    });
  });

  it('keeps a record that lists only entrypoints under its name with them', async () => {
    // `material/table` publishes `material/table/x` and no root of that name.
    const table = (version?: string) => ({
      ...lib('material/table', { version }),
      entries: { 'material/table/x': file('material/table/x') },
    });
    const { init, load, packages } = await pages([
      entry('shell', table()),
      entry('mfe', table('1.1.0')),
    ]);

    expect(packages('material/table', 'material/table/x')).toEqual({
      'material/table': 'material/table',
      'material/table/x': 'material/table',
    });
    expect(init.imports).toEqual({ 'material/table/x': at('shell', 'material/table/x') });
    expect(load.actions['material/table']!.action).toBe('skip');
  });

  it('runs pooled sibling libraries that import each other from one build', async () => {
    // `u` imports `t`: two packages, coupled only by their shared `pool` label. mfe's strict `t` rejects the
    // shell's, so the pool scopes both for mfe; without the label mfe would scope `t` alone.
    const { init, load } = await pages(
      [
        entry('shell', lib(T, { pool: 'c' }), lib(U, { pool: 'c' })),
        entry(
          'mfe',
          lib(T, { pool: 'c', strict: '1.1.0' }),
          lib(U, { pool: 'c', version: '1.1.0' })
        ),
      ],
      { edges: { [U]: T } }
    );

    expect(scopeOf(init, 'mfe')).toEqual({ [T]: at('mfe', T), [U]: at('mfe', U) });
    expect(scopeOf(load.merged, 'mfe')).toEqual({ [T]: at('mfe', T), [U]: at('mfe', U) });
  });

  it('scopes only the library a remote rejects when siblings that import each other share no label', async () => {
    // The trade-off the `pool` label exists for: unlabelled, `u` and `t` are two packages decided apart, so mfe
    // runs its own `t` and takes the shell's `u`, whose `t` is the shell's: a consumer-scope leak.
    const entries = [
      entry('shell', lib(T), lib(U)),
      entry('mfe', lib(T, { strict: '1.1.0' }), lib(U, { version: '1.1.0' })),
    ];
    const p = fresh(['shell']);
    const init = await p.runInit(entries);

    expect(scopeOf(init, 'mfe')).toEqual({ [T]: at('mfe', T) });
    expect(init.imports[U]).toBe(at('shell', U));
    const leaks = pageTears({
      importMap: init,
      entries,
      hosts: ['shell'],
      importsOf: importsIn(entries, { [U]: T }),
    });
    expect(leaks.map(({ remote, causes }) => [remote, causes])).toEqual([
      ['mfe', { [T]: ['consumer-scope'] }],
    ]);
  });

  it('runs a pooled library under an undeclared build of the one it imports from one build', async () => {
    // The undeclared `t` is the npm package `@s/c`; the declared `t/sort` is a package of its own that imports it.
    const { init, load } = await pages([
      entry('shell', lib(T, { npm: true, pool: 'c' }), lib(SORT, { pool: 'c' })),
      entry(
        'mfe',
        lib(T, { npm: true, pool: 'c', strict: '1.1.0' }),
        lib(SORT, { pool: 'c', version: '1.1.0' })
      ),
    ]);

    expect(scopeOf(init, 'mfe')).toEqual({ [T]: at('mfe', T), [SORT]: at('mfe', SORT) });
    expect(scopeOf(load.merged, 'mfe')).toEqual({ [T]: at('mfe', T), [SORT]: at('mfe', SORT) });
  });
});

// #118: with `devtools.preferDevBuilds`, page-load init makes a dev build the basis of its version. The #117
// shape: a single-entry 0.0.0 workspace library the shell doesn't ship, built by both remotes. Equal coverage,
// so without the flag the name hands it to mfe2.
describe('devtools.preferDevBuilds', () => {
  const X = '@s/x';
  const devLib = (name: string, o: { shareScope?: string } = {}): DenseSharedInfo => ({
    ...lib(name, { version: '0.0.0' }),
    requiredVersion: '0.0.0',
    ...o,
    dev: { entryPoint: '/workspace/projects/x/src/public-api.ts' },
  });
  const staticLib = (name: string, o: { shareScope?: string } = {}): DenseSharedInfo => ({
    ...lib(name, { version: '0.0.0' }),
    requiredVersion: '0.0.0',
    ...o,
  });
  const entries = (o: { shareScope?: string } = {}) => [
    entry('shell', lib('@s/fw')),
    entry('team/mfe1', lib('@s/fw'), devLib(X, o)),
    entry('mfe2', staticLib(X, o)),
  ];
  const debugging = (preferDevBuilds: boolean) => {
    const p = fresh(['shell']);
    p.config.devtools.preferDevBuilds = preferDevBuilds;
    return p;
  };

  it('serves the dev build with the flag on, and the name winner with it off', async () => {
    expect((await debugging(true).runInit(entries())).imports[X]).toBe(at('team/mfe1', X));
    expect((await debugging(false).runInit(entries())).imports[X]).toBe(at('mfe2', X));
  });

  it('stores the dev mark whatever the flag', async () => {
    const p = debugging(false);
    await p.runInit(entries());

    expect(p.record(X).versions[0]!.remotes.map(r => [r.name, r.dev])).toEqual([
      ['mfe2', undefined],
      ['team/mfe1', true],
    ]);
  });

  it('serves the dev build on a reload that refetches the remotes', async () => {
    const p = debugging(false);
    await p.runInit(entries());

    p.reload();
    p.config.devtools.preferDevBuilds = true;
    p.config.profile.overrideCachedRemotesIfURLMatches = true;
    expect((await p.runInit(entries())).imports[X]).toBe(at('team/mfe1', X));
  });

  // Why the docs ask for a refetch: the dev copy takes the basis, but serving prices builds and mfe2's cached
  // copy costs no download.
  it('keeps serving a cached static copy that was not refetched', async () => {
    const p = debugging(false);
    await p.runInit(entries());

    p.reload();
    p.config.devtools.preferDevBuilds = true;
    const [shell, mfe1, mfe2] = entries();
    const redeployed = { ...mfe1!, url: `${url('team/mfe1')}v2/remoteEntry.json` } as RemoteEntry;
    const map = await p.runInit([shell!, redeployed, mfe2!]);

    expect(p.record(X).versions[0]!.remotes.map(r => [r.name, r.cached])).toEqual([
      ['team/mfe1', false],
      ['mfe2', true],
    ]);
    expect(map.imports[X]).toBe(at('mfe2', X));
  });

  // The map committed at init already serves mfe2's copy, so a runtime load must not repoint it. This shape lands the
  // dev copy in a skip row; that dynamic init never ranks dev first is structural: update-cache passes no preferDev.
  it('keeps the committed map when a dev build loads at runtime', async () => {
    const p = debugging(true);
    const [shell, mfe1, mfe2] = entries();
    await p.runInit([shell!, mfe2!]);
    const { merged } = await p.runDynamic(mfe1!);

    expect(p.record(X).versions.map(v => [v.action, v.remotes.map(r => r.name)])).toEqual([
      ['share', ['mfe2']],
      ['skip', ['team/mfe1']],
    ]);
    expect(merged.imports[X]).toBe(at('mfe2', X));
  });

  it('leads the strict scope with the dev build', async () => {
    const leads = async (preferDevBuilds: boolean) => {
      const p = debugging(preferDevBuilds);
      await p.runInit(entries({ shareScope: 'strict' }));
      return p.adapters.sharedExternalsRepo.getFromScope('strict')[X]!.versions[0]!.remotes[0]!
        .name;
    };

    expect(await leads(true)).toBe('team/mfe1');
    expect(await leads(false)).toBe('mfe2');
  });
});
