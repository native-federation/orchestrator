import type { ConfigContract } from 'lib/core/2.app/config';
import type {
  DenseSharedInfo,
  RemoteEntry,
  SharedExternal,
  SharedVersion,
  SharedVersionAction,
} from 'lib/core/1.domain';
import { GLOBAL_SCOPE } from 'lib/core/1.domain';
import { createSharedExternalsRepository } from 'lib/core/3.adapters/storage/shared-externals.repository';
import { createVersionCheck } from 'lib/core/3.adapters/checks/version.check';
import { globalThisStorageEntry } from 'lib/core/4.config/storage/global-this.storage';
import { NFError } from 'lib/core/native-federation.error';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import { mockVersionRemote } from 'lib/testing/domain/externals/version.mock';
import { pageFaults } from 'lib/testing/pooling/page-graph';
import { portfolio } from 'lib/testing/pooling/portfolio';
import { auditDecideWrites } from 'lib/testing/decide-write-audit';
import type { DrivingContract } from '../driving-ports/driving.contract';
import { createDecideServingBuilds } from './decide-serving-builds';

describe('createDecideServingBuilds', () => {
  let config: ConfigContract;
  let adapters: DrivingContract;

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();
    adapters.versionCheck = createVersionCheck();
    adapters.sharedExternalsRepo = createSharedExternalsRepository({
      storage: globalThisStorageEntry('nf-decide-serving-builds'),
      clearStorage: true,
    });
  });

  type Copy = {
    remote: string;
    req?: string;
    strict?: boolean;
    ships?: string[];
    cached?: boolean;
  };

  // Each copy ships the external it sits in, or what `ships` lists.
  const row = (
    external: string,
    tag: string,
    action: SharedVersionAction,
    copies: Copy[]
  ): SharedVersion => ({
    tag,
    host: false,
    action,
    remotes: copies.map(c =>
      mockVersionRemote(c.remote, external, {
        requiredVersion: c.req ?? `~${tag}`,
        strictVersion: c.strict ?? false,
        cached: c.cached,
        ...(c.ships ? { entries: Object.fromEntries(c.ships.map(e => [e, `${e}.js`])) } : {}),
      })
    ),
  });

  const seed = (
    externals: Record<string, SharedVersion[] | SharedExternal>,
    shareScope = GLOBAL_SCOPE
  ) => {
    for (const [name, value] of Object.entries(externals))
      adapters.sharedExternalsRepo.addOrUpdate(
        name,
        Array.isArray(value) ? { dirty: false, versions: value } : value,
        shareScope
      );
  };

  const stored = (shareScope = GLOBAL_SCOPE) =>
    adapters.sharedExternalsRepo.getFromScope(shareScope);

  const rowsOf = (name: string, shareScope = GLOBAL_SCOPE) =>
    stored(shareScope)[name]!.versions.map(
      v => `${v.tag}:${v.action}:[${v.remotes.map(r => r.name).join(',')}]`
    );

  // Every fixture also holds the step to the stringify rule it replaced (decide-write-audit.ts).
  const decide = () =>
    auditDecideWrites(adapters.sharedExternalsRepo, createDecideServingBuilds(config, adapters))();

  it('stores the serving build on every external of the package, skip- and scope-only ones included', async () => {
    seed({
      fw: [row('fw', '2.0.0', 'share', [{ remote: 'a', ships: ['fw', 'fw/testing', 'fw/extra'] }])],
      'fw/testing': [row('fw/testing', '2.0.0', 'skip', [{ remote: 'b' }])],
      'fw/extra': [row('fw/extra', '1.0.0', 'scope', [{ remote: 'c', strict: true }])],
      other: [row('other', '1.0.0', 'share', [{ remote: 'c' }])],
    });

    await decide();

    expect(stored().fw!.servingBuild).toBe('a');
    expect(stored()['fw/testing']!.servingBuild).toBe('a');
    expect(stored()['fw/extra']!.servingBuild).toBe('a');
    // Another package decides on its own.
    expect(stored().other!.servingBuild).toBe('c');
  });

  it('decides each named share scope on its own and writes into it', async () => {
    seed({ fw: [row('fw', '2.0.0', 'share', [{ remote: 'a' }])] });
    seed({ fw: [row('fw', '1.0.0', 'share', [{ remote: 'b' }])] }, 'team');

    await decide();

    expect(stored().fw!.servingBuild).toBe('a');
    expect(stored('team').fw!.servingBuild).toBe('b');
  });

  it('removes the field from a package that has no share row left', async () => {
    seed({
      fw: {
        dirty: false,
        servingBuild: 'a',
        versions: [row('fw', '1.0.0', 'scope', [{ remote: 'a', strict: true }])],
      },
    });

    await decide();

    // Removed, not stored as `undefined`.
    expect('servingBuild' in stored().fw!).toBe(false);
  });

  // The serving build ships every secondary below, so each still resolves once it follows.
  const shipsAll = { remote: 'a', ships: ['fw', 'fw/testing', 'fw/other'] };

  describe('a secondary shared at another tag than the serving build', () => {
    const splitPackage = () =>
      seed({
        fw: [row('fw', '2.0.0', 'share', [shipsAll])],
        'fw/testing': [row('fw/testing', '1.0.0', 'share', [{ remote: 'b', strict: true }])],
        'fw/other': [row('fw/other', '1.5.0', 'share', [{ remote: 'c' }])],
      });

    it('moves a strict copy whose range rejects the serving tag to scope and a non-strict one to skip', async () => {
      splitPackage();

      await decide();

      expect(rowsOf('fw')).toEqual(['2.0.0:share:[a]']);
      expect(rowsOf('fw/testing')).toEqual(['1.0.0:scope:[b]']);
      expect(rowsOf('fw/other')).toEqual(['1.5.0:skip:[c]']);
      expect(config.log.error).not.toHaveBeenCalled();
    });

    it('throws for the strict copy under strictExternalCompatibility', async () => {
      config.strict.strictExternalCompatibility = true;
      splitPackage();

      await expect(decide()).rejects.toEqual(
        new NFError('External fw/testing@1.0.0 could not be shared.')
      );
      expect(config.log.error).toHaveBeenCalledWith(
        3,
        "[b][fw/testing@1.0.0] Is not compatible with requiredRange '~1.0.0' of shared fw@2.0.0."
      );
    });
  });

  // A flat package served by a@1.0.0. b and d each skipped onto their secondary's newer share row (c, e), which
  // their strict ranges accept; once those rows follow the serving tag, neither range accepts what serves them.
  describe('a strict skip copy whose range rejects the serving tag', () => {
    const skipsOntoNewer = () =>
      seed({
        fw: [row('fw', '1.0.0', 'share', [{ remote: 'a', ships: ['fw', 'fw/a', 'fw/b'] }])],
        'fw/a': [
          row('fw/a', '2.1.0', 'share', [{ remote: 'c' }]),
          row('fw/a', '2.0.0', 'skip', [{ remote: 'b', req: '^2.0.0', strict: true }]),
          row('fw/a', '1.0.0', 'skip', [{ remote: 'a' }]),
        ],
        'fw/b': [
          row('fw/b', '3.1.0', 'share', [{ remote: 'e' }]),
          row('fw/b', '3.0.0', 'skip', [{ remote: 'd', req: '^3.0.0', strict: true }]),
          row('fw/b', '1.0.0', 'skip', [{ remote: 'a' }]),
        ],
      });

    it('runs each such remote from its own build', async () => {
      skipsOntoNewer();

      await decide();

      expect(rowsOf('fw/a')).toEqual(['2.1.0:skip:[c]', '2.0.0:scope:[b]', '1.0.0:share:[a]']);
      expect(rowsOf('fw/b')).toEqual(['3.1.0:skip:[e]', '3.0.0:scope:[d]', '1.0.0:share:[a]']);
      expect(config.log.error).not.toHaveBeenCalled();
    });

    it('throws for the first such copy in record order under strictExternalCompatibility', async () => {
      config.strict.strictExternalCompatibility = true;
      skipsOntoNewer();

      await expect(decide()).rejects.toEqual(
        new NFError('External fw/a@2.0.0 could not be shared.')
      );
      expect(config.log.error).toHaveBeenCalledTimes(1);
      expect(config.log.error).toHaveBeenCalledWith(
        3,
        "[b][fw/a@2.0.0] Is not compatible with requiredRange '^2.0.0' of shared fw@1.0.0."
      );
    });
  });

  // The npm two-tag host: h ships the root at 2.0.0 and a wildcard secondary stamped 1.0.0 (one external, two
  // rows); r ships that secondary flat at 1.0.0 under a strict `~1.0.0`. All cached (a warm page), so no tag costs
  // a download and h serves at its newest tag. The host publishes `fw/a` at 1.0.0, so r is covered and does not
  // fall back, yet its own `fw/a` share row sits at another tag than the serving one and follows it: the one place
  // the follow path still meets a strict copy that rejects the serving tag. Today's behaviour, pinned; r would
  // accept the host's 1.0.0 file it is covered by.
  describe("a strict copy covered by a host's file at the host's other tag", () => {
    const twoTagHost = () =>
      seed({
        'fw/a': [row('fw/a', '1.0.0', 'share', [{ remote: 'r', strict: true, cached: true }])],
        fw: [
          { ...row('fw', '2.0.0', 'share', [{ remote: 'h', cached: true }]), host: true },
          {
            ...row('fw', '1.0.0', 'share', [{ remote: 'h', ships: ['fw/a'], cached: true }]),
            host: true,
          },
        ],
      });

    it('scopes it on following the serving tag', async () => {
      twoTagHost();

      await decide();

      expect(rowsOf('fw/a')).toEqual(['1.0.0:scope:[r]']);
      expect(config.log.error).not.toHaveBeenCalled();
    });

    it('throws for it under strictExternalCompatibility', async () => {
      config.strict.strictExternalCompatibility = true;
      twoTagHost();

      await expect(decide()).rejects.toEqual(
        new NFError('External fw/a@1.0.0 could not be shared.')
      );
      expect(config.log.error).toHaveBeenCalledWith(
        3,
        "[r][fw/a@1.0.0] Is not compatible with requiredRange '~1.0.0' of shared fw@2.0.0."
      );
    });
  });

  describe('a pooled package', () => {
    const versions = {
      fw: [row('fw', '2.0.0', 'share', [shipsAll])],
      'fw/testing': [row('fw/testing', '1.0.0', 'share', [{ remote: 'b', strict: true }])],
    };
    // As the election stores it: the same pool and winner on every member.
    const seedPool = (poolWinner?: string) =>
      seed(
        Object.fromEntries(
          Object.entries(versions).map(([name, rows]) => [
            name,
            {
              dirty: false,
              poolName: 'p',
              ...(poolWinner ? { poolWinner } : {}),
              versions: structuredClone(rows),
            },
          ])
        )
      );

    it('keeps the rows the election placed and stores its winner as the serving build', async () => {
      seedPool('a');

      await decide();

      expect(stored().fw!.versions).toEqual(versions.fw);
      expect(stored()['fw/testing']!.versions).toEqual(versions['fw/testing']);
      expect(stored()['fw/testing']!.servingBuild).toBe('a');
    });

    it('stores the widest copy of the root as the serving build without a winner, and keeps the rows', async () => {
      seedPool();

      await decide();

      expect(stored().fw!.versions).toEqual(versions.fw);
      expect(stored()['fw/testing']!.versions).toEqual(versions['fw/testing']);
      expect(stored().fw!.servingBuild).toBe('a');
      expect(stored()['fw/testing']!.servingBuild).toBe('a');
    });
  });

  it('redirects a secondary that has a share row of its own at the serving tag', async () => {
    seed({
      fw: [row('fw', '2.0.0', 'share', [{ remote: 'a', ships: ['fw', 'fw/testing'] }])],
      'fw/testing': [
        row('fw/testing', '2.0.0', 'share', [{ remote: 'e' }]),
        row('fw/testing', '1.0.0', 'share', [{ remote: 'b' }]),
      ],
    });

    await decide();

    expect(rowsOf('fw/testing')).toEqual(['2.0.0:share:[e]', '1.0.0:skip:[b]']);
  });

  describe('a remote shipping a specifier the serving build lacks', () => {
    // a and b each ship a specifier the other lacks and cost the same; a is the root's basis.
    const a = { remote: 'a', ships: ['fw', 'fw/other'] };

    it('falls back before the package follows the serving build, so its strict range never fails init', async () => {
      config.strict.strictExternalCompatibility = true;
      // b's testing is listed in its own `fw` record (v5 shape), not stored as a flat `fw/testing` external, so
      // the fallback leaves the one record and no `fw/testing` rows.
      seed({
        fw: [
          row('fw', '2.0.0', 'share', [a]),
          row('fw', '1.0.0', 'share', [{ remote: 'b', strict: true, ships: ['fw', 'fw/testing'] }]),
        ],
      });

      await decide();

      expect(rowsOf('fw')).toEqual(['2.0.0:share:[a]', '1.0.0:scope:[b]']);
      expect(config.log.error).not.toHaveBeenCalled();
    });

    it("puts a newer copy's scope row above an older serving build", async () => {
      // The newer copy is not strict, so it skips to the older majority; its emptied row has to give its place
      // to the scope row, or the record would stop being newest-first.
      seed({
        'dep-a': [
          row('dep-a', '2.2.0', 'skip', [
            { remote: 'team/mfe-n', req: '^2.2.0', ships: ['dep-a', 'dep-a/extra'] },
          ]),
          row(
            'dep-a',
            '2.1.0',
            'share',
            Array.from({ length: 4 }, (_, i) => ({ remote: `team/maj${i + 1}` }))
          ),
        ],
      });

      await decide();

      expect(rowsOf('dep-a')).toEqual([
        '2.2.0:scope:[team/mfe-n]',
        '2.1.0:share:[team/maj1,team/maj2,team/maj3,team/maj4]',
      ]);
    });
  });

  // b ships fw{fw, fw/x} at 2.0.0; r ships only fw/x, at 3.0.0. 4.x stored r's flat fw/x as an external of its
  // own, whose election took r's newer copy while b served fw. In the v5 shape r's record is `fw` listing fw/x, so
  // the package elects once: r's newer tag serves it, and b, whose `^2.0.0` rejects that tag, runs its whole
  // package from its own build.
  describe('a newer build that ships only a secondary of the package', () => {
    const shared = (
      name: string,
      version: string,
      strictVersion: boolean,
      specifiers = [name]
    ): DenseSharedInfo => ({
      packageName: name,
      version,
      requiredVersion: `^${version}`,
      singleton: true,
      strictVersion,
      entries: Object.fromEntries(specifiers.map(s => [s, `${s.replace('/', '_')}.js`])),
    });
    const entry = (name: string, ...sharedInfo: DenseSharedInfo[]): RemoteEntry =>
      ({
        name,
        url: `http://${name}/remoteEntry.json`,
        exposes: [],
        shared: sharedInfo,
      }) as unknown as RemoteEntry;
    const page = (strict: boolean) => [
      entry('b', shared('fw', '2.0.0', false, ['fw', 'fw/x'])),
      entry('r', shared('fw', '3.0.0', strict, ['fw/x'])),
    ];

    let storage = 0;
    const init = async (strict: boolean, order: (e: RemoteEntry[]) => RemoteEntry[]) => {
      const p = portfolio(
        {},
        { storage: `nf-dsb-serving-skip-${storage++}`, realRepositories: true }
      );
      p.config.strict.strictImportMap = true;
      const entries = order(page(strict));
      const map = await p.runInit(entries);
      const rows = () =>
        Object.fromEntries(
          Object.entries(p.stored()).map(([name, e]) => [
            name,
            e.versions.map(v => `${v.tag}:${v.action}:[${v.remotes.map(r => r.name)}]`),
          ])
        );
      return { p, map, rows, entries };
    };

    describe.each([
      ['b first', (e: RemoteEntry[]) => e],
      ['r first', (e: RemoteEntry[]) => [...e].reverse()],
    ])('%s', (_, order) => {
      // v5: r's copy, not b's, is the one share row (see above), and b runs from its own build.
      it("publishes r's copy as the one share row, and runs b from its own build", async () => {
        const { p, map, rows, entries } = await init(false, order);

        expect(rows()).toEqual({ fw: ['3.0.0:share:[r]', '2.0.0:scope:[b]'] });
        expect(map.imports).toEqual({ 'fw/x': 'http://r/fw_x.js' });
        expect(map.scopes?.['http://b/']).toEqual({
          fw: 'http://b/fw.js',
          'fw/x': 'http://b/fw_x.js',
        });
        expect(pageFaults({ importMap: map, entries })).toEqual({});
        // strictImportMap is on: two share rows of one external would have warned and thrown.
        expect(p.config.log.warn).not.toHaveBeenCalled();
      });

      // v5: r's strict copy serves the package, so no strict range rejects the serving tag; b still runs from its
      // own build.
      it("serves r's strict copy and keeps b on its own build", async () => {
        const { map, rows } = await init(true, order);

        expect(rows()).toEqual({ fw: ['3.0.0:share:[r]', '2.0.0:scope:[b]'] });
        expect(map.imports).toEqual({ 'fw/x': 'http://r/fw_x.js' });
      });

      it('stores and maps the same on a warm init', async () => {
        const { p, map, rows, entries } = await init(false, order);
        const cold = rows();

        p.reload();
        p.config.strict.strictImportMap = true;
        const warm = await p.runInit(entries);

        expect(rows()).toEqual(cold);
        expect(warm).toEqual(map);
        expect(p.config.log.warn).not.toHaveBeenCalled();
      });
    });
  });

  // The host ships fw/testing only, beside r's fw at another tag; r's build lacks fw/testing. In the v5 shape the
  // host's record is `fw` listing only fw/testing, so the host leads the package's share row at its tag and r, whose
  // build the host's copy does not cover, runs from its own scope. 4.x stored the host's flat fw/testing as an
  // external of its own that r's fw served, so the host's copy fell back to a scope row instead.
  describe('a host that ships only a secondary of a package', () => {
    const shared = (name: string, version: string): DenseSharedInfo =>
      ({
        packageName: name,
        version,
        requiredVersion: `^${version}`,
        singleton: true,
        strictVersion: false,
        entries: { [name]: `${name.replace('/', '_')}.js` },
      }) as DenseSharedInfo;
    const entry = (name: string, ...sharedInfo: DenseSharedInfo[]): RemoteEntry =>
      ({
        name,
        url: `http://${name}/remoteEntry.json`,
        exposes: [],
        shared: sharedInfo,
      }) as unknown as RemoteEntry;

    let storage = 0;
    it.each([true, false])(
      "leads the package's share row with its host flag and scopes r, again on a warm init (host first=%s)",
      async hostFirst => {
        const p = portfolio(
          {},
          { storage: `nf-dsb-host-${storage++}`, realRepositories: true, hosts: ['host'] }
        );
        const host = entry('host', {
          ...shared('fw', '1.0.0'),
          entries: { 'fw/testing': 'fw_testing.js' },
        });
        const r = entry('r', shared('fw', '2.0.0'));
        const entries = hostFirst ? [host, r] : [r, host];
        const rows = () =>
          Object.fromEntries(
            Object.entries(p.stored()).map(([name, e]) => [
              name,
              e.versions.map(v => `${v.tag}:${v.action}:${v.host}:[${v.remotes.map(c => c.name)}]`),
            ])
          );

        const cold = await p.runInit(entries);
        const stored = rows();
        p.reload();
        const warm = await p.runInit(entries);

        // v5: the host's row shares and r's scopes (see above).
        expect(stored).toEqual({ fw: ['2.0.0:scope:false:[r]', '1.0.0:share:true:[host]'] });
        expect(cold.imports).toEqual({ 'fw/testing': 'http://host/fw_testing.js' });
        expect(cold.scopes?.['http://r/']).toEqual({ fw: 'http://r/fw.js' });
        expect(rows()).toEqual(stored);
        expect(warm).toEqual(cold);

        // Re-elected, the host's row leads its package again.
        p.reload();
        const reelected = await p.touch('fw');

        expect(rows()).toEqual(stored);
        expect(reelected).toEqual(cold);
      }
    );
  });

  // The strict share scope keeps every tag apart, so no build serves a package there. One serving
  // build would skip the other remote's copy, or throw under strictVersion + strictExternalCompatibility.
  describe('the strict share scope', () => {
    const shared = (version: string, strictVersion: boolean): DenseSharedInfo =>
      ({
        packageName: '@fw/core',
        version,
        requiredVersion: version,
        singleton: true,
        strictVersion,
        shareScope: 'strict',
        entries: { '@fw/core': `${version}/fw_core.js` },
      }) as DenseSharedInfo;
    const entry = (name: string, ...sharedInfo: DenseSharedInfo[]): RemoteEntry =>
      ({
        name,
        url: `http://${name}/remoteEntry.json`,
        exposes: [],
        shared: sharedInfo,
      }) as unknown as RemoteEntry;

    let storage = 0;
    describe.each([
      ['a first', (e: RemoteEntry[]) => e],
      ['b first', (e: RemoteEntry[]) => [...e].reverse()],
    ])('%s', (_, order) => {
      it.each([
        [false, false],
        [false, true],
        [true, false],
        [true, true],
      ])(
        'maps each remote to its own tag and stores no serving build (strictVersion=%s, strictExternalCompatibility=%s)',
        async (strictVersion, strict) => {
          const p = portfolio(
            {},
            {
              storage: `nf-dsb-strict-${storage++}`,
              realRepositories: true,
              scope: 'strict',
              strict,
            }
          );
          const entries = order([
            entry('a', shared('2.1.0', strictVersion)),
            entry('b', shared('2.2.0', strictVersion)),
          ]);

          const map = await p.runInit(entries);

          const core = p.stored()['@fw/core']!;
          expect(
            core.versions.map(v => `${v.tag}:${v.action}:[${v.remotes.map(r => r.name)}]`)
          ).toEqual(['2.2.0:share:[b]', '2.1.0:share:[a]']);
          expect('servingBuild' in core).toBe(false);
          expect(map.imports).toEqual({});
          expect(map.scopes).toEqual({
            'http://a/': { '@fw/core': 'http://a/2.1.0/fw_core.js' },
            'http://b/': { '@fw/core': 'http://b/2.2.0/fw_core.js' },
          });
        }
      );
    });
  });

  describe('on a second run', () => {
    beforeEach(() =>
      seed({
        fw: [row('fw', '2.0.0', 'share', [shipsAll])],
        'fw/testing': [row('fw/testing', '1.0.0', 'share', [{ remote: 'b', strict: true }])],
        'fw/other': [row('fw/other', '1.5.0', 'share', [{ remote: 'c' }])],
        gone: {
          dirty: false,
          servingBuild: 'x',
          versions: [row('gone', '1.0.0', 'scope', [{ remote: 'x', strict: true }])],
        },
      })
    );

    it('writes nothing', async () => {
      await decide();
      const addOrUpdate = vi.spyOn(adapters.sharedExternalsRepo, 'addOrUpdate');

      await decide();

      expect(addOrUpdate).not.toHaveBeenCalled();
    });

    it('decides what the first run decided', async () => {
      await decide();
      const first = structuredClone(stored());

      await decide();

      expect(stored()).toEqual(first);
    });
  });

  // `sameShape` compares copies by identity, which holds only while no helper edits a copy's fields. A copy
  // frozen before deciding makes any such write throw (specs run in strict mode), so each fixture below runs
  // frozen and unfrozen and must decide the same. Together they reach every rewrite: following and redirecting
  // (`redirectRow`), sharing the serving build's skipped copy (`shareServingCopies`), falling back
  // (`scopeRemote`), and merging rows (`mergeRows`).
  describe('never edits a copy', () => {
    const fixtures: Record<string, () => Record<string, SharedVersion[]>> = {
      'split package': () => ({
        fw: [row('fw', '2.0.0', 'share', [shipsAll])],
        'fw/testing': [row('fw/testing', '1.0.0', 'share', [{ remote: 'b', strict: true }])],
        'fw/other': [row('fw/other', '1.5.0', 'share', [{ remote: 'c' }])],
      }),
      'strict skips onto newer rows': () => ({
        fw: [row('fw', '1.0.0', 'share', [{ remote: 'a' }])],
        'fw/a': [
          row('fw/a', '2.1.0', 'share', [{ remote: 'c' }]),
          row('fw/a', '2.0.0', 'skip', [{ remote: 'b', req: '^2.0.0', strict: true }]),
          row('fw/a', '1.0.0', 'skip', [{ remote: 'a' }]),
        ],
      }),
      "the serving build's skipped copy": () => ({
        fw: [row('fw', '2.0.0', 'share', [{ remote: 'b', ships: ['fw', 'fw/x'] }])],
        'fw/x': [
          row('fw/x', '3.0.0', 'share', [{ remote: 'r' }]),
          row('fw/x', '2.0.0', 'skip', [{ remote: 'b' }]),
        ],
      }),
      'a share row redirected onto a skip row': () => ({
        fw: [row('fw', '2.0.0', 'share', [{ remote: 'a', ships: ['fw', 'fw/testing'] }])],
        'fw/testing': [
          row('fw/testing', '2.0.0', 'share', [{ remote: 'e' }]),
          row('fw/testing', '1.0.0', 'share', [{ remote: 'b' }]),
          row('fw/testing', '1.0.0', 'skip', [{ remote: 'f' }]),
        ],
      }),
      'a fallback to scope rows': () => ({
        fw: [
          row('fw', '2.0.0', 'share', [
            { remote: 'a', ships: ['fw', 'fw/other'] },
            { remote: 'b' },
          ]),
        ],
        'fw/testing': [row('fw/testing', '1.0.0', 'share', [{ remote: 'b' }])],
      }),
    };

    const decideOver = async (versions: Record<string, SharedVersion[]>, frozen: boolean) => {
      adapters.sharedExternalsRepo = createSharedExternalsRepository({
        storage: globalThisStorageEntry(`nf-decide-frozen-${frozen}`),
        clearStorage: true,
      });
      seed(versions);
      if (frozen)
        for (const external of Object.values(stored()))
          for (const version of external.versions) version.remotes.forEach(Object.freeze);
      await createDecideServingBuilds(config, adapters)();
      return JSON.stringify(stored());
    };

    it.each(Object.keys(fixtures))('%s', async name => {
      const unfrozen = await decideOver(fixtures[name]!(), false);
      const frozen = await decideOver(fixtures[name]!(), true);

      expect(frozen).toEqual(unfrozen);
      expect(frozen).not.toEqual(JSON.stringify({}));
    });
  });

  // A scope decides the same again unless something wrote to it: this page before deciding, or a runtime load
  // since its last decide (stored as undecided).
  describe('which scopes it decides', () => {
    // The step bare: the audit reads every scope itself.
    const decidedScopes = async () => {
      const getFromScope = vi.spyOn(adapters.sharedExternalsRepo, 'getFromScope');
      await createDecideServingBuilds(config, adapters)();
      const read = getFromScope.mock.calls.map(([scope]) => scope);
      getFromScope.mockRestore();
      return read;
    };

    beforeEach(() => {
      seed({ fw: [row('fw', '2.0.0', 'share', [{ remote: 'a' }])] });
      seed({ fw: [row('fw', '1.0.0', 'share', [{ remote: 'b' }])] }, 'team');
    });

    it('decides every scope written since the last commit', async () => {
      expect(await decidedScopes()).toEqual([GLOBAL_SCOPE, 'team']);
      expect(stored().fw!.servingBuild).toBe('a');
    });

    it('never reads a scope nothing wrote since it was decided', async () => {
      adapters.sharedExternalsRepo.commit();

      expect(await decidedScopes()).toEqual([]);
    });

    it('decides a scope a runtime load left undecided, and stores it as decided', async () => {
      adapters.sharedExternalsRepo.commit();
      adapters.sharedExternalsRepo.markUndecided('team');

      expect(await decidedScopes()).toEqual(['team']);
      expect(stored('team').fw!.servingBuild).toBe('b');
      expect(adapters.sharedExternalsRepo.isUndecided('team')).toBe(false);
    });

    it('decides only the scope this page wrote', async () => {
      adapters.sharedExternalsRepo.commit();
      seed({ fw: [row('fw', '1.0.0', 'share', [{ remote: 'c' }])] }, 'team');

      expect(await decidedScopes()).toEqual(['team']);
      expect(stored('team').fw!.servingBuild).toBe('c');
    });

    // Pins the current design choice, not a settled rule: like pooling's skip of a clean scope, a skipped scope
    // is not checked again (docs/version-resolver.md §"One build per package").
    it('refuses nothing in a skipped scope when strictExternalCompatibility is switched on later', async () => {
      seed({
        fw: [row('fw', '2.0.0', 'share', [shipsAll])],
        'fw/testing': [row('fw/testing', '1.0.0', 'share', [{ remote: 'b', strict: true }])],
      });
      adapters.sharedExternalsRepo.commit();
      config.strict.strictExternalCompatibility = true;

      await expect(decide()).resolves.toBeUndefined();
      adapters.sharedExternalsRepo.markUndecided(GLOBAL_SCOPE);
      await expect(decide()).rejects.toThrow(NFError);
    });
  });

  // The init right after a cold one finds nothing to decide: the cold init committed, and the import-map step's
  // `cached` writes after deciding are committed with it.
  it('decides nothing on the first warm init after a cold one', async () => {
    const p = portfolio({}, { storage: 'nf-dsb-first-warm', realRepositories: true });
    const pkg = (name: string, version: string): DenseSharedInfo =>
      ({
        packageName: name,
        version,
        requiredVersion: `^${version}`,
        singleton: true,
        strictVersion: false,
        entries: { [name]: `${name}.js` },
      }) as DenseSharedInfo;
    const entries = ['a', 'b'].map(
      (name, i) =>
        ({
          name,
          url: `http://${name}/remoteEntry.json`,
          exposes: [],
          shared: [pkg('fw', `2.${i}.0`), pkg('fw/x', `2.${i}.0`)],
        }) as unknown as RemoteEntry
    );
    await p.runInit(entries);
    p.reload();

    // A decided scope is always marked decided, so no call means no scope was decided.
    const markDecided = vi.spyOn(p.adapters.sharedExternalsRepo, 'markDecided');
    await p.runInit(entries);

    expect(markDecided).not.toHaveBeenCalled();
    expect(p.writes()).toBe(0);
  });
});
