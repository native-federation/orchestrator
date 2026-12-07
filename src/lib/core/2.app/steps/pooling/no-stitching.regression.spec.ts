import type { DenseSharedInfo, ImportMap, RemoteEntry } from 'lib/core/1.domain';
import { npmPackageOf } from 'lib/core/1.domain/externals/specifier';
import { portfolio } from 'lib/testing/pooling/portfolio';
import { CHUNK_PREFIX } from 'lib/testing/pooling/generate-portfolio';
import { importsFrom, pageFaults, resolve, type PageFaults } from 'lib/testing/pooling/page-graph';
import { createGetShared } from 'lib/module-federation/get-shared';

/**
 * One build per package: for each remote, every specifier of one package resolves to files of one build. Each
 * case runs the init (or dynamic) flow end to end and judges the map with the page-wide oracle: every remote
 * imports all it ships, and each file's imports resolve through the scopes matching that file's own URL
 * (closest referrer), not the remote that started the chain.
 *
 * A case that still fails carries `known`, the oracle's verdict on today's map: the target spec is registered
 * as `it.fails` and a sibling spec pins `known`, so a crash or a different failure turns red. A case without
 * `known` runs the target spec for real.
 * The harness's own no-tear oracle is off: it compares tags only, so it passes every case here.
 */

const CORE = '@fw/core';
const INTEROP = '@fw/core/interop';
const TESTING = '@fw/core/testing';
const SUB = '@fw/core/sub';
const A = '@fw/core/a';
const B = '@fw/core/b';
const X = '@fw/core/x';
const FORMS = '@fw/forms';
const RXJS = 'rxjs';

type SharedOpts = {
  entrypoints?: string[];
  chunked?: boolean;
  version?: string;
  range?: string;
  strict?: boolean;
  pool?: string | false;
  shareScope?: string;
};

const file = (s: string) => `${s.replace(/^@/, '').replace(/\//g, '_')}.js`;

// One package at 17.0.0 (`~17.0.0`) in the `fw` pool unless `pool: false`; `chunked` gives its files one
// internal chunk of their own.
const shared = (packageName: string, opts: SharedOpts = {}): DenseSharedInfo => {
  const chunk = `chunk-browser-${file(packageName).slice(0, -3)}`;
  return {
    packageName,
    version: opts.version ?? '17.0.0',
    requiredVersion: opts.range ?? '~17.0.0',
    singleton: true,
    strictVersion: opts.strict ?? false,
    ...(opts.pool === false ? {} : { pool: opts.pool ?? 'fw' }),
    ...(opts.shareScope ? { shareScope: opts.shareScope } : {}),
    ...(opts.chunked
      ? { chunks: { [`${CHUNK_PREFIX}/${chunk}`]: { file: `${chunk}.js`, initial: true } } }
      : {}),
    entries: Object.fromEntries([packageName, ...(opts.entrypoints ?? [])].map(s => [s, file(s)])),
  };
};

// A flat-chunking build's internals, as the chunk pseudo-external it ships (under the generator's prefix, which
// the page oracle reads as a chunk record).
const flatChunk = (remote: string): DenseSharedInfo => ({
  packageName: `${CHUNK_PREFIX}/chunk-${remote}`,
  version: '0.0.0',
  requiredVersion: '0.0.0',
  singleton: false,
  strictVersion: false,
  entries: { [`${CHUNK_PREFIX}/chunk-${remote}`]: `chunk-${remote}.js` },
});

const at = (version: string) => ({ version, range: `~${version}` });

// The v5 shape of a build that ships entrypoints of a package without its root: one record named by the npm
// package, listing only those entrypoints (as core 5 builds it, and the v4 converter rewrites a flat secondary).
const listing = (specifiers: string[], opts: SharedOpts = {}): DenseSharedInfo => ({
  ...shared(npmPackageOf(specifiers[0]!), opts),
  entries: Object.fromEntries(specifiers.map(s => [s, file(s)])),
});

// A spec-local stand-in for the v4 converter's grouping of flat per-subpath records, kept until legacy/02: each
// joins the record named by its npm package, or a second record of that name where its metadata differ.
const asPublished = (sharedInfo: DenseSharedInfo[]): DenseSharedInfo[] => {
  const out: DenseSharedInfo[] = [];
  const sameBuild = (a: DenseSharedInfo, b: DenseSharedInfo) =>
    (
      ['version', 'requiredVersion', 'strictVersion', 'singleton', 'pool', 'shareScope'] as const
    ).every(key => a[key] === b[key]);
  for (const info of sharedInfo) {
    const npm = npmPackageOf(info.packageName);
    const into = out.find(o => o.packageName === npm && sameBuild(o, info));
    if (into) {
      into.entries = { ...into.entries, ...info.entries };
      if (info.chunks) into.chunks = { ...into.chunks, ...info.chunks };
    } else out.push({ ...info, packageName: npm });
  }
  return out;
};

// Names stay lower case: they become URL hosts, which a browser lowercases.
const entry = (name: string, ...sharedInfo: DenseSharedInfo[]): RemoteEntry => ({
  $version: 'v5',
  name,
  url: `http://${name}/remoteEntry.json`,
  exposes: [],
  shared: asPublished(sharedInfo),
});

type Case = {
  name: string;
  entries: RemoteEntry[];
  // `'reload'` opens a new page that runs a warm init over the stored record before the next load.
  dynamic?: (RemoteEntry | 'reload')[];
  // After the loads, a new page runs a warm init over the stored record; that page's map is judged.
  reload?: boolean;
  // `strict.strictExternalCompatibility`.
  strict?: boolean;
  hosts?: string[];
  scope?: string;
  // What a file imports beyond its own package's entrypoints and chunks.
  deps?: Record<string, string[]>;
  // The case's own expectations on the fixed map, beyond the oracle verdict.
  expectMap?: (map: ImportMap) => void;
  // The oracle's verdict on the fixed map, when a fault is the intended outcome.
  expectFaults?: Record<string, PageFaults>;
  // While the case still fails: the oracle's verdict on today's map.
  known?: Record<string, PageFaults>;
};

let storage = 0;
const run = async (c: Case) => {
  const p = portfolio(
    {},
    {
      storage: `nf-no-stitching-${storage++}`,
      realRepositories: true,
      assertNoTear: false,
      hosts: c.hosts ?? [],
      strict: c.strict,
      ...(c.scope && { scope: c.scope }),
    }
  );
  let map: ImportMap = await p.runInit(c.entries);
  // Per load, the `imports` keys its delta re-declares: a browser rejects each one.
  const remapped: string[][] = [];
  for (const d of c.dynamic ?? []) {
    if (d === 'reload') {
      p.reload();
      map = await p.runInit();
      remapped.push([]);
      continue;
    }
    const { committed, importMap, merged } = await p.runDynamic(d);
    remapped.push(Object.keys(importMap.imports).filter(key => key in committed.imports));
    map = merged;
  }
  if (c.reload) {
    p.reload();
    map = await p.runInit();
  }
  const faults = pageFaults({
    importMap: map,
    entries: [...c.entries, ...(c.dynamic ?? []).filter(d => d !== 'reload')],
    hosts: c.hosts,
    importsOf: importsFrom(c.deps ?? {}),
  });
  return { map, faults, remapped };
};

const register = (c: Case) => {
  (c.known ? it.fails : it)(c.name, async () => {
    const { map, faults, remapped } = await run(c);
    expect(faults).toEqual(c.expectFaults ?? {});
    expect(remapped).toEqual((c.dynamic ?? []).map(() => []));
    c.expectMap?.(map);
  });
  if (c.known) {
    const known = c.known;
    const kinds = [...new Set(Object.values(known).flatMap(Object.keys))].sort().join(', ');
    it(`${c.name}: today ${kinds}`, async () => {
      const { faults } = await run(c);
      expect(faults).toEqual(known);
    });
  }
};

const pools = ['fw', false] as const;

describe('a remote runs every specifier of a package from one build', () => {
  const cases: Case[] = [
    // Unpooled. The host's core leads the 17.0.0 row; b's copy adds interop, whose file imports b's chunk. The
    // host's build lacks interop, so b runs core from its own build, chunk included.
    {
      name: 'serves no chunked entrypoint beside another copy of its version (unpooled)',
      hosts: ['a'],
      entries: [
        entry('b', shared(CORE, { pool: false, chunked: true, entrypoints: [INTEROP] })),
        entry(
          'a',
          shared(CORE, { pool: false, chunked: true }),
          shared(FORMS, { pool: false, chunked: true })
        ),
      ],
    },
    // Pooled: the host pins core in round 1 and lacks interop, so mfe runs core from its own build, its chunked
    // interop included.
    {
      name: 'serves no chunked entrypoint beside the pinned host core',
      hosts: ['host'],
      entries: [
        entry('mfe', shared(CORE, { chunked: true, entrypoints: [INTEROP] })),
        entry('host', shared(CORE, { chunked: true })),
      ],
    },
    // u and chunked c ship interop at the host's core tag. Round 1 borrows nothing for the host, so the map
    // never publishes c's interop, which would bind c's core internals beside the host's core.
    {
      name: "serves no chunked copy's entrypoint beside the host's core",
      hosts: ['host'],
      entries: [
        entry(
          'c',
          shared(CORE, { chunked: true, entrypoints: [INTEROP] }),
          shared(FORMS, { chunked: true })
        ),
        entry('u', shared(CORE, { entrypoints: [INTEROP] }), shared(FORMS)),
        entry('host', shared(CORE), shared(FORMS)),
      ],
      expectMap: map => expect(map.imports[INTEROP]).not.toBe('http://c/fw_core_interop.js'),
    },
    // r3 wins with core alone; r1 (kept off the map by forms) and chunked r0 ship testing at its tag. Round 1
    // borrows nothing, so the map never publishes r0's testing beside r3's core.
    {
      name: "runs testing from its core's build when only a chunked copy ships it globally",
      entries: [
        entry('r0', shared(CORE, { ...at('17.0.1'), chunked: true, entrypoints: [TESTING] })),
        entry('r1', shared(CORE, { ...at('17.0.1'), entrypoints: [TESTING] }), shared(FORMS)),
        entry('r2', shared(FORMS, at('17.0.1'))),
        entry('r3', shared(CORE, at('17.0.1')), shared('@fw/x')),
      ],
    },
    // mfe2 is dense core@2 listing testing; mfe1 is flat core@1, strict, so it runs its own
    // core, and its own testing external is that package's only share row. Core's row claims the testing
    // specifier first, so mfe1 runs mfe2's testing, which binds core through mfe2's URL: core 1.0.0 with
    // testing 2.0.0. In a named share scope and in the global one.
    ...(['custom', 'strict', undefined] as const).map((shareScope): Case => {
      const pin = (version: string) => ({
        pool: false as const,
        strict: true,
        shareScope,
        version,
        range: `^${version}`,
      });
      return {
        name: `claims no entrypoint for a remote on its own build (scope=${shareScope ?? 'global'})`,
        scope: shareScope,
        entries: [
          entry('mfe2', shared(CORE, { ...pin('2.0.0'), entrypoints: [TESTING] })),
          entry('mfe1', shared(CORE, pin('1.0.0')), shared(TESTING, pin('1.0.0'))),
        ],
        expectMap: map =>
          expect(resolve(map, TESTING, 'http://mfe1/expose.js')).toBe(
            'http://mfe1/fw_core_testing.js'
          ),
      };
    }),
    // u ships core with interop, unchunked, and scopes rxjs to its own strict 6.6.0; the host
    // h ships core without interop and rxjs 7.8.0. Both files import rxjs, each through its own URL: the host's
    // build lacks interop, so u runs core from its own build, and both of u's files bind rxjs 6.6.0 through u's
    // scope. Without a host the same map leaks the winner's scope, a separate defect that one build per package
    // does not fix, so that variant is not here.
    ...pools.flatMap(pool =>
      [undefined, 'custom'].map((shareScope): Case => ({
        name: `binds no file's imports through another build's scope (pool=${pool}, scope=${shareScope ?? 'global'})`,
        scope: shareScope,
        hosts: ['h'],
        deps: { [INTEROP]: [RXJS], [CORE]: [RXJS] },
        entries: [
          entry(
            'u',
            shared(CORE, { pool, shareScope, entrypoints: [INTEROP] }),
            shared(RXJS, {
              pool: false,
              shareScope,
              version: '6.6.0',
              range: '6.6.0',
              strict: true,
            })
          ),
          entry(
            'h',
            shared(CORE, { pool, shareScope }),
            shared(RXJS, { pool: false, shareScope, version: '7.8.0', range: '^7.0.0' })
          ),
        ],
      }))
    ),
    // No host: chunked dense r0 ships core{core, testing}; chunked flat r1 ships core,
    // testing and forms and wins, yet the core row (r0's) claims testing.
    {
      name: "claims no entrypoint the winner ships itself from another build's row",
      entries: [
        entry('r0', shared(CORE, { chunked: true, entrypoints: [TESTING] })),
        entry(
          'r1',
          shared(CORE, { chunked: true }),
          shared(TESTING, { chunked: true }),
          shared(FORMS, { chunked: true })
        ),
      ],
      expectMap: map => expect(map.imports[TESTING]).toBe('http://r1/fw_core_testing.js'),
    },
    // With a host: the dense chunked host lists testing;
    // flat-chunked r ships it as an external of its own, registered before its core, so r's testing row claims
    // the specifier first.
    ...pools.map((pool): Case => ({
      name: `claims none of the host's own entrypoints from a remote's row (pool=${pool})`,
      hosts: ['host'],
      entries: [
        entry(
          'r',
          shared(TESTING, { pool }),
          shared(CORE, { pool }),
          shared(FORMS, { pool }),
          flatChunk('r')
        ),
        entry('host', shared(CORE, { pool, chunked: true, entrypoints: [TESTING] })),
      ],
      expectMap: map => expect(map.imports[TESTING]).toBe('http://host/fw_core_testing.js'),
    })),
    // b's `core/b` imports `core/a`. The host a ships core and `core/a` but not `core/b`, so b and r each run
    // core from their own build and `core/a` binds their own copy, chunked or not.
    ...[true, false].map((chunked): Case => ({
      name: `runs no entrypoint that imports a sibling another build serves (chunked=${chunked})`,
      hosts: ['a'],
      entries: [
        entry('b', shared(CORE, { chunked, entrypoints: [A, B] })),
        entry('r', shared(CORE, { chunked, entrypoints: [A, B] })),
        entry('a', shared(CORE, { chunked, entrypoints: [A] })),
      ],
    })),
    // b and r ship interop, which the host's core lacks, so each runs core from its own build. Interop imports
    // forms: b's binds b's strict 16.0.0 through b's URL, r's binds the map's forms (17).
    {
      name: "binds no sibling package through the scope of another build's entrypoint",
      hosts: ['a'],
      deps: { [INTEROP]: [FORMS] },
      entries: [
        entry(
          'b',
          shared(CORE, { entrypoints: [INTEROP] }),
          shared(FORMS, { pool: false, version: '16.0.0', range: '16.0.0', strict: true })
        ),
        entry('r', shared(CORE, { entrypoints: [INTEROP] }), shared(FORMS, { pool: false })),
        entry('a', shared(CORE), shared(FORMS, { pool: false })),
      ],
    },
    // Unchunked, so nothing loads twice and the tag oracle passes it: the flat host r0 ships core and core/sub
    // as externals of their own, dense r1 ships core{core, core/sub}. The core row serves r1's sub (the
    // version's union) before r0's own sub row claims it, so both run core from two builds.
    {
      name: 'serves no entrypoint of a package from another build than its root (unchunked)',
      hosts: ['r0'],
      entries: [
        entry('r1', shared(CORE, { entrypoints: [SUB] })),
        entry('r0', shared(CORE), shared(SUB)),
      ],
    },
    // The host wins the pool but ships only core/sub; chunked d and unchunked u ship core{core, core/sub}. The
    // host borrows no root and runs its own sub: nobody runs d's core internals beside the host's sub chunk.
    {
      name: 'runs a pooled package wholly from each build whose root the winner, shipping only a secondary, lacks',
      hosts: ['host'],
      entries: [
        entry('d', shared(CORE, { chunked: true, entrypoints: [SUB] })),
        entry('u', shared(CORE, { entrypoints: [SUB] })),
        entry('host', listing([SUB], { chunked: true })),
      ],
      expectMap: map => {
        expect(map.imports[SUB]).toBe('http://host/fw_core_sub.js');
        // v5: the host's sub sits in its `@fw/core` record, so the host's build serves the package and d and u,
        // whose root it lacks, each run the whole package from their own build. 4.x elected core apart from the
        // host's flat sub, so u ran from d's build in a subpool.
        expect(map.scopes?.['http://u/']?.[CORE]).toBe('http://u/fw_core.js');
        expect(map.scopes?.['http://u/']?.[SUB]).toBe('http://u/fw_core_sub.js');
        expect(map.scopes?.['http://d/']?.[SUB]).toBe('http://d/fw_core_sub.js');
      },
    },
    // A remote loaded at runtime ships interop, which the page lacks: it runs core and interop from its own
    // build, with its bundle's chunk mapped in its own scope.
    ...pools.map((pool): Case => ({
      name: `maps the chunks of every entrypoint a dynamic remote runs (pool=${pool})`,
      hosts: ['host'],
      entries: [entry('host', shared(CORE, { pool, chunked: true }))],
      dynamic: [entry('mfe4', shared(CORE, { pool, chunked: true, entrypoints: [INTEROP] }))],
    })),
    // The dense chunked host lists testing; flat r, loaded at runtime, ships strict core@16 and testing@16,
    // which the page serves at 17. r runs both from its own build, in its own scope: the delta maps nothing in
    // `imports`, which a browser would reject for a key the page already maps.
    ...[true, false].map((flatChunks): Case => ({
      name: `remaps no entrypoint the page already maps (flat chunks=${flatChunks})`,
      hosts: ['host'],
      entries: [
        entry('host', shared(CORE, { pool: false, chunked: true, entrypoints: [TESTING] })),
      ],
      dynamic: [
        entry(
          'r',
          shared(TESTING, { pool: false, version: '16.0.0', range: '^16.0.0', strict: true }),
          shared(CORE, { pool: false, version: '16.0.0', range: '^16.0.0', strict: true }),
          ...(flatChunks ? [flatChunk('r')] : [])
        ),
      ],
    })),
    // As above with r's ranges lenient, and with r at the host's own tag: nothing scopes r, so it follows the
    // host for the whole package. Its flat testing has no share row of its own, yet the host's core row
    // already serves it, so the load maps no key of its own.
    ...['16.0.0', '17.0.0'].flatMap(version =>
      [true, false].map((flatChunks): Case => ({
        name: `follows the page's build of a package a flat remote loads at runtime (${version}, flat chunks=${flatChunks})`,
        hosts: ['host'],
        entries: [
          entry('host', shared(CORE, { pool: false, chunked: true, entrypoints: [TESTING] })),
        ],
        dynamic: [
          entry(
            'r',
            shared(TESTING, { pool: false, version, range: `^${version}` }),
            shared(CORE, { pool: false, version, range: `^${version}` }),
            ...(flatChunks ? [flatChunk('r')] : [])
          ),
        ],
        expectMap: map => {
          expect(resolve(map, CORE, 'http://r/expose.js')).toBe('http://host/fw_core.js');
          expect(resolve(map, TESTING, 'http://r/expose.js')).toBe(
            'http://host/fw_core_testing.js'
          );
        },
      }))
    ),
    // Unpooled, all lenient. The host's 17.2.0 build ships core alone; r0's 17.1.0 build ships core and sub, so
    // init runs r0 wholly from its own build. r7, loaded at runtime at 17.0.0, ships core and sub too: the
    // map serves only core, so r7 runs both from its own build, on the load's page and on the next one.
    ...[false, true].map((reload): Case => ({
      name: `runs a loaded remote wholly from its own build when the page serves only part of its package (reload=${reload})`,
      hosts: ['host'],
      deps: { [SUB]: [CORE] },
      entries: [
        entry('host', shared(CORE, { pool: false, version: '17.2.0', range: '^17.0.0' })),
        entry(
          'r0',
          shared(CORE, { pool: false, version: '17.1.0', range: '^17.0.0', entrypoints: [SUB] })
        ),
      ],
      dynamic: [
        entry(
          'r7',
          shared(CORE, { pool: false, version: '17.0.0', range: '^17.0.0', entrypoints: [SUB] })
        ),
      ],
      reload,
      expectMap: map => {
        expect(map.imports[CORE]).toBe('http://host/fw_core.js');
        expect(resolve(map, CORE, 'http://r7/expose.js')).toBe('http://r7/fw_core.js');
        expect(resolve(map, SUB, 'http://r7/expose.js')).toBe('http://r7/fw_core_sub.js');
      },
    })),
    // A load at a newer patch the page's build satisfies (1.0.1 under `~1.0.0`): with the same entrypoints it
    // runs the page's build; with an entrypoint the page lacks, its whole package from its own.
    ...pools.flatMap(pool =>
      [false, true].map((extra): Case => ({
        name: `runs a load at a compatible tag ${extra ? 'with an extra entrypoint from its own build' : "from the page's build"} (pool=${pool})`,
        hosts: ['host'],
        deps: { [INTEROP]: [CORE] },
        entries: [entry('host', shared(CORE, { pool, version: '1.0.0', range: '~1.0.0' }))],
        dynamic: [
          entry(
            'mfe',
            shared(CORE, {
              pool,
              version: '1.0.1',
              range: '~1.0.0',
              ...(extra && { entrypoints: [INTEROP] }),
            })
          ),
        ],
        expectMap: map => {
          const owner = extra ? 'mfe' : 'host';
          expect(resolve(map, CORE, 'http://mfe/expose.js')).toBe(`http://${owner}/fw_core.js`);
          if (extra)
            expect(resolve(map, INTEROP, 'http://mfe/expose.js')).toBe(
              'http://mfe/fw_core_interop.js'
            );
        },
      }))
    ),
    // The host ships only testing@1.0.0; r ships core@2.0.0 that lists testing. The host keeps its own testing
    // and r runs core and testing from its own build. Clean in either registration order.
    ...pools.flatMap(pool =>
      [true, false].map((hostFirst): Case => {
        const host = entry('host', listing([TESTING], { pool, ...at('1.0.0') }));
        const r = entry('r', shared(CORE, { pool, ...at('2.0.0'), entrypoints: [TESTING] }));
        return {
          name: `runs a package wholly from its own build when the host ships only a secondary (pool=${pool}, host first=${hostFirst})`,
          hosts: ['host'],
          entries: hostFirst ? [host, r] : [r, host],
          expectMap: map => {
            // v5: unpooled as pooled, the host's testing sits in its `@fw/core` record, whose row leads the
            // package at the host's tag. 4.x let r's core row serve the host's flat testing when unpooled.
            expect(map.imports[TESTING]).toBe('http://host/fw_core_testing.js');
            expect(resolve(map, CORE, 'http://r/expose.js')).toBe('http://r/fw_core.js');
            expect(resolve(map, TESTING, 'http://r/expose.js')).toBe('http://r/fw_core_testing.js');
          },
        };
      })
    ),
    // Unpooled, c ships core and core/sub at 17.1.0 as flat externals under a strict `^17.1.0`. s's strict sub
    // 18.1.1 and c's strict sub 17.1.0 reject each other, so each sub is scoped to its own remote; c's core accepts
    // a's 17.1.1, and a's build serves the package without a sub. c runs both from its own build, not its sub
    // beside a's core.
    ...[true, false].map((consumerFirst): Case => {
      const a = entry('a', shared(CORE, { pool: false, version: '17.1.1', range: '^17.1.1' }));
      const s = entry('s', shared(SUB, { pool: false, ...at('18.1.1'), strict: true }));
      const c = entry(
        'c',
        shared(CORE, { pool: false, version: '17.1.0', range: '^17.1.0', strict: true }),
        shared(SUB, { pool: false, version: '17.1.0', range: '^17.1.0', strict: true })
      );
      return {
        name: `runs a package wholly from its own build when its flat secondary is scoped and the serving build lacks it (consumer first=${consumerFirst})`,
        entries: consumerFirst ? [c, a, s] : [a, s, c],
      };
    }),
    // d serves core{core, core/sub} at c's own tag, so it covers c's sub; but s's strict sub 17.2.0 and c's
    // strict sub 17.1.0 reject each other, so each sub is scoped to its own remote. c runs both from its own build,
    // not its own sub beside d's core.
    ...[true, false].map((consumerFirst): Case => {
      const d = entry('d', shared(CORE, { pool: false, ...at('17.1.0'), entrypoints: [SUB] }));
      const s = entry('s', shared(SUB, { pool: false, ...at('17.2.0'), strict: true }));
      const c = entry(
        'c',
        shared(CORE, { pool: false, ...at('17.1.0'), strict: true }),
        shared(SUB, { pool: false, ...at('17.1.0'), strict: true })
      );
      return {
        name: `runs a package wholly from its own build when its flat secondary is scoped and the serving build covers it (consumer first=${consumerFirst})`,
        entries: consumerFirst ? [c, d, s] : [d, s, c],
      };
    }),
    // Unpooled. r1 ships core at 1.0.0 with `core/a`; r2 (strict `^2.0.0`) and r3 ship `core/a` alone, at 2.0.0
    // and 2.1.0. r2 never runs `core/a` at a tag its range rejects. In a named share scope and in the global one.
    ...[undefined, 'custom'].map((shareScope): Case => {
      const u = (version: string, opts: SharedOpts = {}) => ({
        pool: false as const,
        shareScope,
        ...at(version),
        ...opts,
      });
      return {
        name: `runs a strict secondary at the newest tag its range accepts (scope=${shareScope ?? 'global'})`,
        scope: shareScope,
        entries: [
          entry('r1', shared(CORE, { ...u('1.0.0'), entrypoints: [A] })),
          entry('r2', listing([A], u('2.0.0', { range: '^2.0.0', strict: true }))),
          entry('r3', listing([A], u('2.1.0'))),
        ],
        // v5: the package elects once, so r3's 2.1.0 serves it, r2's range accepts that tag and r2 follows it,
        // and r1, whose `~1.0.0` rejects it, runs from its own build. 4.x elected `core/a` apart from the root,
        // and r2's skip row then followed r1's tag, which its range rejects, so r2 ran its own build.
        expectMap: map => {
          expect(resolve(map, A, 'http://r2/expose.js')).toBe('http://r3/fw_core_a.js');
          expect(resolve(map, A, 'http://r1/expose.js')).toBe('http://r1/fw_core_a.js');
        },
      };
    }),
    // As above under strictExternalCompatibility, with r2 also shipping `core/x`, which r1 lacks: r2 runs the
    // package from its own build for coverage, so its strict range refuses nothing, and the warm page's decide
    // reads r2's stored scope rows the same way.
    {
      name: 'refuses no strict copy on a warm init whose remote fell back for coverage',
      strict: true,
      reload: true,
      entries: [
        entry(
          'r1',
          shared(CORE, { pool: false, ...at('1.0.0') }),
          shared(A, { pool: false, ...at('1.0.0') })
        ),
        entry(
          'r2',
          shared(A, { pool: false, version: '2.0.0', range: '^2.0.0', strict: true }),
          shared(X, { pool: false, ...at('2.0.0') })
        ),
        entry('r3', shared(A, { pool: false, ...at('2.1.0') })),
      ],
      expectMap: map => {
        expect(resolve(map, A, 'http://r2/expose.js')).toBe('http://r2/fw_core_a.js');
        expect(resolve(map, X, 'http://r2/expose.js')).toBe('http://r2/fw_core_x.js');
      },
    },
    // As above with r2 shipping core too, at 2.1.0 and lenient, so it would follow r1's core: its strict `core/a`
    // rejects r1's 1.0.0, so r2 runs both from its own build, not its `core/a` beside r1's core.
    {
      name: 'runs a package wholly from its own build when its strict secondary rejects the serving tag',
      entries: [
        entry(
          'r1',
          shared(CORE, { pool: false, ...at('1.0.0'), strict: true }),
          shared(A, { pool: false, ...at('1.0.0') })
        ),
        entry(
          'r2',
          shared(CORE, { pool: false, ...at('2.1.0') }),
          shared(A, { pool: false, version: '2.1.0', range: '^2.1.0', strict: true })
        ),
      ],
      expectMap: map => {
        expect(resolve(map, CORE, 'http://r2/expose.js')).toBe('http://r2/fw_core.js');
        expect(resolve(map, A, 'http://r2/expose.js')).toBe('http://r2/fw_core_a.js');
      },
    },
    // r, loaded at runtime under strict compatibility, ships core/sub without core; a's build has no sub. The load
    // runs r's sub from r's own scope, and the next page's warm init keeps it there instead of publishing it beside
    // a's core. r's sub still imports a's core, the one stitch a cold init of the same portfolio has too.
    {
      name: 'runs a secondary a load ships without its root from its own scope on the warm page, as a cold init does',
      entries: [entry('a', shared(CORE))],
      dynamic: [
        entry(
          'r',
          { ...shared(CORE, { strict: true }), entries: { [SUB]: file(SUB) } },
          shared(FORMS, { strict: true })
        ),
      ],
      strict: true,
      deps: { [SUB]: [CORE] },
      reload: true,
      expectFaults: { r: { stitched: ['@fw/core: a r'] } },
      expectMap: map => {
        expect(map.imports[SUB]).toBeUndefined();
        expect(resolve(map, SUB, 'http://r/expose.js')).toBe('http://r/fw_core_sub.js');
      },
    },
    // A package that ships entrypoints only, like Material: w labels `core/a` (with forms), x ships `core/b`
    // unlabelled. Both entrypoints join the pool through their package, so `core/b` never takes w's build as its
    // serving build, which ships no `core/b`, and x runs it from its own.
    ...[undefined, 'custom'].flatMap(shareScope =>
      [true, false].map((labelledFirst): Case => {
        const w = entry('w', shared(A, { shareScope }), shared(FORMS, { shareScope }));
        const x = entry('x', shared(B, { pool: false, shareScope }));
        return {
          name: `maps an unlabelled entrypoint of a package whose sibling is pooled (labelled first=${labelledFirst}, scope=${shareScope ?? 'global'})`,
          scope: shareScope,
          entries: labelledFirst ? [w, x] : [x, w],
          expectMap: map => {
            expect(resolve(map, A, 'http://w/expose.js')).toBe('http://w/fw_core_a.js');
            expect(resolve(map, B, 'http://x/expose.js')).toBe('http://x/fw_core_b.js');
          },
        };
      })
    ),
    // As above with `core/b` labelled into another pool: the package's entrypoints merge the two pools.
    {
      name: 'maps both entrypoints of a package whose entrypoints are labelled into two pools',
      entries: [
        entry('w', shared(A), shared(FORMS)),
        entry('x', shared(B, { pool: 'ui' }), shared('@ui/kit', { pool: 'ui' })),
      ],
      expectMap: map => {
        expect(resolve(map, A, 'http://w/expose.js')).toBe('http://w/fw_core_a.js');
        expect(resolve(map, B, 'http://x/expose.js')).toBe('http://x/fw_core_b.js');
      },
    },
    // w labels `core/a` and ships `core/b` unlabelled at 1.0.0; x ships `core/b` at 2.0.0. The pool elects one
    // build for both entrypoints: x's newer build, which w's `~1.0.0` rejects, so w runs its whole family from its
    // own build and never runs its `core/a` beside x's `core/b`.
    {
      name: 'runs a labelled and an unlabelled entrypoint of one package from one build',
      entries: [
        entry(
          'w',
          shared(A, at('1.0.0')),
          shared(B, { pool: false, ...at('1.0.0') }),
          shared(FORMS, at('1.0.0'))
        ),
        entry('x', shared(B, { pool: false, ...at('2.0.0') })),
      ],
      expectMap: map => {
        expect(resolve(map, A, 'http://w/expose.js')).toBe('http://w/fw_core_a.js');
        expect(resolve(map, B, 'http://w/expose.js')).toBe('http://w/fw_core_b.js');
        expect(resolve(map, B, 'http://x/expose.js')).toBe('http://x/fw_core_b.js');
      },
    },
  ];

  for (const c of cases) register(c);
});

// The strict scope shares every tag side by side and elects no serving build, yet within one tag a remote still
// runs each package from one build: the basis of the root's share row at that tag (else of the package's first
// row there) serves it, and a remote shipping a specifier that build lacks runs the package from its own build.
// b is the remote that stitched before; a and b keep their names, as the basis tie goes to the name.
describe('the strict scope runs a package at one tag from one build', () => {
  const STRICT = 'strict';
  const s = (packageName: string, opts: SharedOpts = {}): DenseSharedInfo =>
    shared(packageName, { pool: false, shareScope: STRICT, ...opts });
  // A dense copy without its root, as ignoreUnusedDeps leaves one nothing imports the root of.
  const rootless = (...entrypoints: string[]): DenseSharedInfo => ({
    ...s(CORE),
    entries: Object.fromEntries(entrypoints.map(e => [e, file(e)])),
  });

  type Pair = Omit<Case, 'entries' | 'dynamic' | 'reload' | 'scope'> & {
    first: RemoteEntry;
    then: RemoteEntry;
  };
  // Each pair at init, and as a runtime load the next page's warm init then serves.
  const pages = ({ first, then, ...c }: Pair): Case[] => [
    { ...c, scope: STRICT, name: `${c.name} (init)`, entries: [first, then] },
    {
      ...c,
      scope: STRICT,
      name: `${c.name} (runtime load, then reload)`,
      entries: [first],
      dynamic: [then],
      reload: true,
    },
  ];

  const cases: Case[] = [
    // Neither build covers the other; a wins the basis on the name.
    ...pages({
      name: 'runs a dense copy beside a basis that lacks one of its entrypoints from its own build',
      first: entry('a', s(CORE, { entrypoints: [X] })),
      then: entry('b', s(CORE, { entrypoints: [SUB] })),
      expectMap: map => {
        expect(resolve(map, CORE, 'http://b/expose.js')).toBe('http://b/fw_core.js');
        expect(resolve(map, CORE, 'http://a/expose.js')).toBe('http://a/fw_core.js');
      },
    }),
    // The host leads the row though b ships more.
    ...pages({
      name: "runs a copy wider than the host's from its own build",
      hosts: ['a'],
      first: entry('a', s(CORE)),
      then: entry('b', s(CORE, { entrypoints: [SUB] })),
      expectMap: map =>
        expect(resolve(map, CORE, 'http://b/expose.js')).toBe('http://b/fw_core.js'),
    }),
    // b's per-subpath core and sub group into one `@fw/core` record (asPublished), so b runs both from its own
    // build. 4.x kept them as rows of their own, each with its own basis (a led core, b led sub).
    ...pages({
      name: 'runs a secondary and its root from one build',
      first: entry('a', s(CORE)),
      then: entry('b', s(CORE), s(SUB)),
      expectMap: map =>
        expect(resolve(map, CORE, 'http://b/expose.js')).toBe('http://b/fw_core.js'),
    }),
    // a ships sub alone; b ships core and sub, so b covers a and serves sub as well. Init only: the runtime
    // variant follows below with its own v5 expectation.
    pages({
      name: 'serves a secondary from the serving build where another copy leads its row',
      first: entry('a', rootless(SUB)),
      then: entry('b', s(CORE, { entrypoints: [SUB] })),
      expectMap: map => {
        expect(resolve(map, SUB, 'http://b/expose.js')).toBe('http://b/fw_core_sub.js');
        expect(resolve(map, SUB, 'http://a/expose.js')).toBe('http://b/fw_core_sub.js');
      },
    })[0]!,
    // v5: a's sub sits in its `@fw/core` record, so b, loaded at runtime, joins a's committed row behind it, as in
    // 'serves a covered copy from the basis': a keeps serving its own sub and b runs its own build. 4.x kept sub
    // and core apart, so b led core's row and served sub to a as well.
    {
      name: 'serves a secondary from the committed basis that ships it alone (runtime load, then reload)',
      scope: STRICT,
      entries: [entry('a', rootless(SUB))],
      dynamic: [entry('b', s(CORE, { entrypoints: [SUB] }))],
      reload: true,
      expectMap: map => {
        expect(resolve(map, SUB, 'http://a/expose.js')).toBe('http://a/fw_core_sub.js');
        expect(resolve(map, SUB, 'http://b/expose.js')).toBe('http://b/fw_core_sub.js');
      },
    },
    // No root external at the tag: the first row's basis (a's `core/a`) serves.
    ...pages({
      name: 'runs a package without a root row from one build',
      first: entry('a', s(A)),
      then: entry('b', s(A), s(B)),
      expectMap: map => expect(resolve(map, A, 'http://b/expose.js')).toBe('http://b/fw_core_a.js'),
    }),
    ...pages({
      name: 'runs a dense copy without its root from one build',
      first: entry('a', rootless(A, X)),
      then: entry('b', rootless(A, B)),
      expectMap: map => expect(resolve(map, A, 'http://b/expose.js')).toBe('http://b/fw_core_a.js'),
    }),
    // Guards, not regressions. b covers a, so a runs b's files rather than its own: no copy falls back needlessly.
    // Init only: loaded at runtime, b joins a's committed row behind it, so a keeps serving and b runs its own
    // build.
    pages({
      name: 'serves a covered copy from the basis',
      first: entry('a', s(CORE)),
      then: entry('b', s(CORE, { entrypoints: [SUB] })),
      expectMap: map =>
        expect(resolve(map, CORE, 'http://a/expose.js')).toBe('http://b/fw_core.js'),
    })[0]!,
    // As above with strictVersion copies, as strict-scope builds usually ship them: a tag scope offers a copy its
    // own tag only, so the range never sends a covered copy to its own build.
    {
      name: 'serves a covered strict-version copy from the basis',
      scope: STRICT,
      entries: [
        entry('a', s(CORE, { strict: true })),
        entry('b', s(CORE, { strict: true, entrypoints: [SUB] })),
      ],
      expectMap: map =>
        expect(resolve(map, CORE, 'http://a/expose.js')).toBe('http://b/fw_core.js'),
    },
    // Rootless with two rows led by different builds: m leads `core/a`, the first row, so m serves `core/b` too
    // although k leads that row.
    {
      name: "serves a package without a root row from its first row's basis",
      scope: STRICT,
      entries: [entry('m', s(A), s(B)), entry('n', s(A)), entry('k', s(B))],
      expectMap: map => expect(resolve(map, B, 'http://k/expose.js')).toBe('http://m/fw_core_b.js'),
    },
    // A strict copy's range is its own tag, so strictExternalCompatibility never refuses a copy that falls back.
    {
      name: 'runs strictVersion copies that fall back without a refusal',
      scope: STRICT,
      strict: true,
      entries: [
        entry('a', s(CORE, { strict: true, entrypoints: [X] })),
        entry('b', s(CORE, { strict: true, entrypoints: [SUB] })),
      ],
    },
  ];

  for (const c of cases) register(c);

  const record = async (entries: RemoteEntry[], hosts: string[] = [], strict = false) => {
    const p = portfolio(
      {},
      {
        storage: `nf-no-stitching-${storage++}`,
        realRepositories: true,
        assertNoTear: false,
        hosts,
        scope: STRICT,
        strict,
      }
    );
    await p.runInit(entries);
    return p;
  };

  // The tag scopes are views: what reaches storage is the stored rows, with the copies the map publishes marked.
  it('stores share rows only, with the serving and the fallback copy cached', async () => {
    const p = await record(
      [entry('a', s(CORE)), entry('b', s(CORE, { entrypoints: [SUB] }))],
      ['a']
    );
    p.reload();
    expect(p.record(CORE)).toEqual({
      dirty: false,
      versions: [
        {
          tag: '17.0.0',
          action: 'share',
          host: true,
          remotes: [
            expect.objectContaining({ name: 'a', cached: true }),
            expect.objectContaining({ name: 'b', cached: true }),
          ],
        },
      ],
    });
  });

  // The URLs getShared hands Module Federation, per specifier.
  const offered = async (p: ReturnType<typeof portfolio>) => {
    const ports = { ...p.adapters, browser: { ...p.adapters.browser } };
    ports.browser.importModule = ((url: string) => Promise.resolve(url)) as never;
    const urls: Record<string, string[]> = {};
    for (const [specifier, list] of Object.entries(createGetShared(ports as never)()))
      for (const shared of list)
        (urls[specifier] ??= []).push(((await shared.get()) as () => string)());
    return urls;
  };

  // b is wider than the committed basis a; its runtime copy runs its own build, so MF must keep a's file.
  it('offers the committed basis after a runtime load joins its row', async () => {
    const p = await record([entry('a', s(CORE))]);
    const { merged } = await p.runDynamic(entry('b', s(CORE, { entrypoints: [SUB] })));

    expect(resolve(merged, CORE, 'http://a/expose.js')).toBe('http://a/fw_core.js');
    expect(await offered(p)).toEqual({ [CORE]: ['http://a/fw_core.js'] });
  });

  // Redeploying b at a new URL evicts its copy and marks the record dirty; electing it would demote 17.0.0 (a
  // skip row, or a scope row for strictVersion copies, or a refusal under strictExternalCompatibility). l then
  // loads 17.0.0 at runtime and joins a's row, so the next page runs both from a's build and offers both tags.
  for (const strictVersion of [false, true])
    for (const compat of [false, true])
      it(`keeps every tag shared across a redeploy (strictVersion=${strictVersion}, strictExternalCompatibility=${compat})`, async () => {
        const core = (version: string) => s(CORE, { strict: strictVersion, ...at(version) });
        const a = entry('a', core('17.0.0'));
        const b2 = { ...entry('b', core('18.0.0')), url: 'http://b2/remoteEntry.json' };
        const l = entry('l', core('17.0.0'));
        const p = await record([a, entry('b', core('18.0.0'))], [], compat);
        p.reload();
        await p.runInit([a, b2]);
        await p.runDynamic(l);
        p.reload();
        const map = await p.runInit();

        expect(p.record(CORE).versions.map(v => [v.tag, v.action])).toEqual([
          ['18.0.0', 'share'],
          ['17.0.0', 'share'],
        ]);
        expect(
          pageFaults({ importMap: map, entries: [a, b2, l], importsOf: importsFrom({}) })
        ).toEqual({});
        expect(resolve(map, CORE, 'http://l/expose.js')).toBe('http://a/fw_core.js');
        expect(await offered(p)).toEqual({
          [CORE]: ['http://b2/fw_core.js', 'http://a/fw_core.js'],
        });
      });

  it('marks the copies of every tag of one external', async () => {
    const p = await record([
      entry('a', s(CORE, { entrypoints: [X] })),
      entry('b', s(CORE, { entrypoints: [SUB] })),
      entry('c', s(CORE, { ...at('18.0.0'), entrypoints: [X] })),
      entry('d', s(CORE, { ...at('18.0.0'), entrypoints: [SUB] })),
    ]);
    p.reload();
    expect(p.record(CORE).versions.flatMap(v => v.remotes.map(r => [r.name, r.cached]))).toEqual([
      ['c', true],
      ['d', true],
      ['a', true],
      ['b', true],
    ]);
  });
});

// The host's files may import a specifier its build never declared (an entrypoint its build skipped, or a dynamic
// `import()` the build tool missed); init sees only what builds declare, so it never fills that gap from another
// build, even one of the same tag. The remote that ships the specifier runs the whole package from its own build
// instead. Dense: r lists interop in its core; flat: r ships interop as an external of its own.
describe('the host never borrows an entrypoint', () => {
  // The host ships only interop, whose file imports core; r ships core alone. The host's import stays
  // unresolved rather than binding r's core, and r runs core from its own build.
  const rootGap = [true, false].map((hostFirst): Case => {
    const host = entry('host', shared(INTEROP));
    const r = entry('r', shared(CORE));
    return {
      name: `leaves the root unmapped when the host ships only a secondary that imports it (host first=${hostFirst})`,
      hosts: ['host'],
      deps: { [INTEROP]: [CORE] },
      entries: hostFirst ? [host, r] : [r, host],
      expectFaults: { host: { unresolved: ['http://host/fw_core_interop.js -> @fw/core'] } },
      expectMap: map => {
        expect(map.imports[CORE]).toBeUndefined();
        expect(resolve(map, CORE, 'http://r/expose.js')).toBe('http://r/fw_core.js');
      },
    };
  });

  // As above, beside r, which ships core and interop, and s, which ships core alone. No remote's copy
  // replaces the host's interop, so the root stays unmapped and the host's import unresolved; r and s each run
  // core from their own build.
  const rootGapBesideFamily = [true, false].map((hostFirst): Case => {
    const host = entry('host', listing([INTEROP]));
    const others = [entry('r', shared(CORE, { entrypoints: [INTEROP] })), entry('s', shared(CORE))];
    return {
      name: `leaves the root unmapped when the host ships only a secondary a remote ships with its root (host first=${hostFirst})`,
      hosts: ['host'],
      deps: { [INTEROP]: [CORE] },
      entries: hostFirst ? [host, ...others] : [...others, host],
      expectFaults: { host: { unresolved: ['http://host/fw_core_interop.js -> @fw/core'] } },
      expectMap: map => {
        expect(map.imports[CORE]).toBeUndefined();
        expect(resolve(map, CORE, 'http://r/expose.js')).toBe('http://r/fw_core.js');
        expect(resolve(map, INTEROP, 'http://r/expose.js')).toBe('http://r/fw_core_interop.js');
        // v5: the host's interop sits in its `@fw/core` record, so the host's build serves the package and s,
        // whose root it lacks, runs its own. 4.x elected core apart from the host's flat interop, and s followed r.
        expect(resolve(map, CORE, 'http://s/expose.js')).toBe('http://s/fw_core.js');
      },
    };
  });

  // Unpooled, the same shape is a gap in the map too: the host's interop sits in its `@fw/core` record, whose row
  // serves the package at the host's tag, so r runs core from its own scope and the root stays unmapped. 4.x
  // served r's core row globally beside the host's flat interop, which then ran core from r's build: a stitch.
  const unpooledRootGap = [true, false].map((hostFirst): Case => {
    const host = entry('host', listing([INTEROP], { pool: false }));
    const r = entry('r', shared(CORE, { pool: false }));
    return {
      name: `leaves the root unmapped when the unpooled host ships only a secondary (host first=${hostFirst})`,
      hosts: ['host'],
      deps: { [INTEROP]: [CORE] },
      entries: hostFirst ? [host, r] : [r, host],
      expectFaults: { host: { unresolved: ['http://host/fw_core_interop.js -> @fw/core'] } },
      expectMap: map => {
        expect(map.imports[CORE]).toBeUndefined();
        expect(map.imports[INTEROP]).toBe('http://host/fw_core_interop.js');
        expect(resolve(map, CORE, 'http://r/expose.js')).toBe('http://r/fw_core.js');
      },
    };
  });

  const cases: Case[] = pools.flatMap(pool =>
    (['dense', 'flat'] as const).flatMap(layout =>
      [true, false].map((hostFirst): Case => {
        const host = entry('host', shared(CORE, { pool }));
        const r =
          layout === 'dense'
            ? entry('r', shared(CORE, { pool, entrypoints: [INTEROP] }))
            : entry('r', shared(CORE, { pool }), shared(INTEROP, { pool }));
        return {
          name: `leaves a specifier the host lacks unmapped even when a same-tag remote ships it (pool=${pool}, ${layout}, host first=${hostFirst})`,
          hosts: ['host'],
          entries: hostFirst ? [host, r] : [r, host],
          expectMap: map => {
            expect(map.imports[CORE]).toBe('http://host/fw_core.js');
            expect(map.imports[INTEROP]).toBeUndefined();
            expect(resolve(map, CORE, 'http://r/expose.js')).toBe('http://r/fw_core.js');
            expect(resolve(map, INTEROP, 'http://r/expose.js')).toBe('http://r/fw_core_interop.js');
          },
        };
      })
    )
  );

  for (const c of [...cases, ...rootGap, ...rootGapBesideFamily, ...unpooledRootGap]) register(c);
});

// One build ships two specifiers the name rule groups into one package, at two tags: sharedMappings with versions
// of their own, or an npm package whose secondary the builder stamps with another version than its root. No
// other build serves both tags, so such a remote runs the whole package from its own build; a host serves all
// its tags itself.
describe('a remote that ships a package at two tags', () => {
  const UI = '@org/shared/ui';
  const UTIL = '@org/shared/util';
  const TABLE = '@m/material/table';
  const BUTTON = '@m/material/button';
  const LIB = '@x/lib';
  const FEATURE = '@x/lib/feature';
  const PKG = '@y/pkg';
  const PKG_SUB = '@y/pkg/sub';

  const loose = (packageName: string, version: string, range = `^${version}`) =>
    shared(packageName, { pool: false, version, range });
  const strictTilde = (packageName: string, version: string) =>
    shared(packageName, { pool: false, ...at(version), strict: true });
  const mappings = (name: string, util = '2.0.0') =>
    entry(name, loose(UI, '1.0.0'), loose(UTIL, util, '^2.0.0'));
  // What the builder emits for a dense build whose secondary carries the stripped range's version.
  const denseTwoTags = (name: string, shareScope?: string) =>
    entry(
      name,
      { ...loose(LIB, '17.1.1', '^17.1.0'), entries: { [LIB]: file(LIB) }, shareScope },
      { ...loose(LIB, '17.1.0', '^17.1.0'), entries: { [FEATURE]: file(FEATURE) }, shareScope }
    );
  const denseLib = (name: string, version: string, range: string, shareScope?: string) =>
    entry(name, shared(LIB, { pool: false, version, range, shareScope, entrypoints: [FEATURE] }));

  const expectDenseHost = (map: ImportMap) => {
    expect(map.imports[LIB]).toBe('http://r1/x_lib.js');
    expect(map.imports[FEATURE]).toBe('http://r1/x_lib_feature.js');
  };

  const cases: Case[] = [
    {
      name: 'runs sharedMappings at two tags from its own build when it is the only remote',
      entries: [mappings('r1')],
    },
    {
      name: 'runs an npm root and its secondary at two tags from its own build when it is the only remote',
      entries: [entry('r1', loose(CORE, '17.0.0'), loose(TESTING, '17.0.1', '^17.0.0'))],
    },
    {
      name: 'runs two secondaries of a root-less package at two tags from its own build',
      entries: [entry('r1', loose(TABLE, '17.0.0'), loose(BUTTON, '17.0.1', '^17.0.0'))],
    },
    // r2's util 2.1.0 serves the package; r1 runs ui and util from its own build.
    ...[true, false].map((twoTagsFirst): Case => {
      const r2 = entry('r2', loose(UTIL, '2.1.0', '^2.0.0'));
      return {
        name: `runs sharedMappings at two tags from its own build beside a remote that ships one of them (two tags first=${twoTagsFirst})`,
        entries: twoTagsFirst ? [mappings('r1'), r2] : [r2, mappings('r1')],
      };
    }),
    // No build ships the package at one tag, so none serves it and each remote runs its own.
    ...['2.0.0', '2.1.0'].map((util): Case => ({
      name: `runs sharedMappings from its own build when every remote ships them at two tags (second util ${util})`,
      entries: [mappings('r1'), mappings('r2', util)],
    })),
    // r1's core is the only root row, so no remote that ships the root can serve the package.
    {
      name: 'runs an npm root and its secondary at two tags from its own build when it ships the only root',
      entries: [
        entry('r1', loose(CORE, '17.0.0'), loose(TESTING, '17.0.1', '^17.0.0')),
        entry('r2', loose(TESTING, '17.1.0', '^17.0.0')),
      ],
    },
    // Both remotes ship the package at two tags, and the strict `~` ranges reject each other's ui.
    {
      name: 'runs strict sharedMappings at two tags from its own build',
      entries: [
        entry('r1', strictTilde(UI, '1.0.0'), strictTilde(UTIL, '2.0.0')),
        entry('r2', strictTilde(UI, '1.0.1'), strictTilde(UTIL, '2.0.0')),
      ],
    },
    {
      name: 'runs a dense build that lists a package at two tags from its own build',
      entries: [denseTwoTags('r1')],
    },
    // The load itself maps both of r1's copies; the next page's warm init decides the package again.
    {
      name: 'runs a two-tag remote from its own build on the page after its load',
      entries: [],
      dynamic: [mappings('r1'), 'reload', entry('r2', loose(UTIL, '2.1.0', '^2.0.0'))],
    },
    // r3's `>=1.9.0` accepts r1's util 2.0.0, so r3's copy skips to r1's row and is no candidate itself.
    {
      name: 'runs a remote whose only copy follows a two-tag build from its own build',
      entries: [mappings('r1'), entry('r3', loose(UTIL, '1.9.0', '>=1.9.0'))],
    },
    // r2's util accepts the host's 2.0.0 and follows it.
    {
      name: 'serves both tags of the host globally',
      hosts: ['r1'],
      entries: [mappings('r1'), entry('r2', loose(UTIL, '2.1.0', '^2.0.0'))],
      expectMap: map => {
        expect(map.imports[UI]).toBe('http://r1/org_shared_ui.js');
        expect(map.imports[UTIL]).toBe('http://r1/org_shared_util.js');
        expect(resolve(map, UTIL, 'http://r2/expose.js')).toBe('http://r1/org_shared_util.js');
      },
    },
    {
      name: 'serves both tags of a dense host globally',
      hosts: ['r1'],
      entries: [denseTwoTags('r1')],
      expectMap: expectDenseHost,
    },
    {
      name: 'serves both tags of a dense host globally beside a remote that ships the package at one',
      hosts: ['r1'],
      entries: [
        denseTwoTags('r1'),
        entry(
          'r2',
          shared(LIB, { pool: false, version: '17.1.1', range: '^17.1.0', entrypoints: [FEATURE] })
        ),
      ],
      expectMap: map => {
        expectDenseHost(map);
        expect(resolve(map, FEATURE, 'http://r2/expose.js')).toBe('http://r1/x_lib_feature.js');
      },
    },
    // Pooled: the host r2 ships the root at 17.2.0-rc.0 and sub at 17.2.1-rc.0; r7's dense copy of the root
    // lists only sub. The pool serves both from r2, so the root stays on the map at r2's tag.
    {
      name: 'serves the root of a pooled package beside a dense copy that lists only its secondary',
      hosts: ['r2'],
      entries: [
        entry(
          'r2',
          shared(PKG, { version: '17.2.0-rc.0', range: '*' }),
          shared(PKG_SUB, { version: '17.2.1-rc.0', range: '*' })
        ),
        entry('r7', {
          ...shared(PKG, { version: '18.0.1', range: '*' }),
          entries: { [PKG_SUB]: file(PKG_SUB) },
        }),
      ],
      expectMap: map => expect(map.imports[PKG]).toBe('http://r2/y_pkg.js'),
    },
  ];

  for (const c of cases) register(c);

  // A runtime load decides every copy before it stores any, so both of r1's externals of `@x/lib` reach the
  // record: with no record yet for the package, and with r0's record already holding it.
  describe('a runtime load of a dense two-tag build', () => {
    const rowsOf = (p: ReturnType<typeof portfolio>, remote: string) =>
      (p.stored()[LIB]?.versions ?? [])
        .filter(v => v.remotes.some(r => r.name === remote))
        .map(v => v.tag);

    for (const shareScope of [undefined, 'sc'])
      for (const known of [false, true])
        it(`stores both of its rows (scope=${shareScope ?? 'global'}, known package=${known})`, async () => {
          const h = entry('h', shared(PKG, { pool: false, shareScope }));
          const r0 = denseLib('r0', '17.1.1', '^17.1.0', shareScope);
          const r1 = denseTwoTags('r1', shareScope);
          const p = portfolio(
            {},
            {
              storage: `nf-no-stitching-${storage++}`,
              realRepositories: true,
              assertNoTear: false,
              hosts: ['h'],
              ...(shareScope && { scope: shareScope }),
            }
          );
          const entries = known ? [h, r0] : [h];
          await p.runInit(entries);
          await p.runDynamic(r1);
          expect(rowsOf(p, 'r1')).toEqual(['17.1.1', '17.1.0']);

          p.reload();
          const map = await p.runInit();
          const faults = pageFaults({
            importMap: map,
            entries: [...entries, r1],
            hosts: ['h'],
            importsOf: importsFrom({}),
          });
          expect(faults).toEqual({});
        });

    // r1's feature copy is strict at `~17.1.0` while r0's 17.1.0 row was stored at `^17.1.0`, so storing it
    // throws after the 17.1.1 copy was stored.
    it('rolls back the copy it stored before a later copy is refused', async () => {
      const r0 = denseLib('r0', '17.1.0', '^17.1.0');
      const r1 = entry(
        'r1',
        { ...loose(LIB, '17.1.1', '^17.1.0'), entries: { [LIB]: file(LIB) } },
        { ...strictTilde(LIB, '17.1.0'), entries: { [FEATURE]: file(FEATURE) } }
      );
      const p = portfolio(
        {},
        { storage: `nf-no-stitching-${storage++}`, realRepositories: true, assertNoTear: false }
      );
      await p.runInit([r0]);
      p.config.strict.strictExternalSameVersionCompatibility = true;

      await expect(p.runDynamic(r1)).rejects.toThrow("Could not process remote 'r1'");
      expect(rowsOf(p, 'r1')).toEqual([]);
      expect(rowsOf(p, 'r0')).toEqual(['17.1.0']);
    });
  });
});

// A runtime load refuses a strict copy only where a cold init keeping the committed builds refuses it: in the
// copy's own external (determine), at the serving tag of a remote that otherwise runs the package whole from one
// build (decide-serving-builds), or in a pool. Every other rejection runs the package from the remote's own build,
// as the cold init's fallback does, and logs nothing.
describe('a strict runtime load refuses only what a cold init keeping the committed builds refuses', () => {
  const P = 'p';
  const PX = 'p/x';
  const PY = 'p/y';
  const flat = (
    name: string,
    version: string,
    range: string,
    o: { strict?: boolean; with?: string[] } = {}
  ) => shared(name, { pool: false, version, range, strict: o.strict, entrypoints: o.with });

  type Outcome =
    { threw: string } | { map: ImportMap; faults: Record<string, PageFaults>; logged: string[] };
  const attempt = async (
    init: RemoteEntry[],
    load: RemoteEntry | undefined,
    strict: boolean,
    hosts: string[],
    latestSharedExternal = false
  ) => {
    const p = portfolio(
      {},
      {
        storage: `nf-no-stitching-${storage++}`,
        realRepositories: true,
        assertNoTear: false,
        hosts,
        strict,
        latestSharedExternal,
      }
    );
    try {
      let map = await p.runInit(init);
      if (load) map = (await p.runDynamic(load)).merged;
      const entries = load ? [...init, load] : init;
      const logged = [
        ...vi.mocked(p.config.log.warn).mock.calls,
        ...vi.mocked(p.config.log.error).mock.calls,
      ].map(([, message]) => String(message));
      return {
        map,
        faults: pageFaults({ importMap: map, entries, hosts, importsOf: importsFrom({}) }),
        logged,
      };
    } catch (e) {
      return { threw: String(e) };
    }
  };
  const cold = (c: Shape, strict: boolean): Promise<Outcome> =>
    attempt([...c.init, c.load], undefined, strict, c.hosts, c.latest);
  const loaded = (c: Shape, strict: boolean): Promise<Outcome> =>
    attempt(c.init, c.load, strict, c.hosts, c.latest);

  type Shape = { init: RemoteEntry[]; load: RemoteEntry; hosts: string[]; latest?: boolean };

  // a and b build 17.1.1 (`^17.1.1`, loose) with different secondaries, c builds 17.0.0 strictly with b's. Every
  // range accepts 17.1.1, so the init shares it, and a strict d at 17.1.1 loads over it as a cold init takes it.
  it('loads a strict remote at the tag the init shares when an older strict copy shares a secondary', async () => {
    const at = (version: string, range: string, strict: boolean, sub: string) =>
      shared(CORE, { pool: false, version, range, strict, entrypoints: [sub] });
    const shape: Shape = {
      init: [
        entry('a', at('17.1.1', '^17.1.1', false, A)),
        entry('b', at('17.1.1', '^17.1.1', false, B)),
        entry('c', at('17.0.0', '^17.0.0', true, B)),
      ],
      load: entry('d', at('17.1.1', '^17.1.1', true, B)),
      hosts: [],
    };

    const runtime = await loaded(shape, true);
    expect(runtime).not.toHaveProperty('threw');
    expect(resolve((runtime as { map: ImportMap }).map, CORE, 'http://b/')).toMatch(
      /^http:\/\/[abd]\//
    );
    expect(await cold(shape, true)).not.toHaveProperty('threw');
  });

  // `r1` is the remote that runs the package from its own build: its scope maps every specifier it ships.
  const ownBuild = (map: ImportMap, specifiers: string[]) =>
    expect(map.scopes?.['http://r1/']).toEqual(
      Object.fromEntries(specifiers.map(s => [s, `http://r1/${file(s)}`]))
    );

  // `elected`: a cold init may elect r1's build for the package, so r1's files are global rows there and scoped
  // rows after the load; either way r1 resolves every specifier it ships to its own file.
  const loads: Record<string, Shape & { own: string[]; elected?: true }> = {
    // In the v5 shape r1's p/x and p/y sit in one `p` record (strict, as p/x's metadata, the row's subject), at a
    // tag a's `^2.0.0` rejects. No host: the cold election takes r1's strict 1.0.0 and runs a from its own build;
    // the load keeps the committed a and runs r1 from its own scope. 4.x kept r1's flat p/x apart from a's p, so
    // r1 ran from its own scope on both pages.
    'a rejected file at the serving tag, with no host': {
      init: [entry('a', flat(P, '2.0.0', '^2.0.0', { with: [PX] }))],
      load: entry('r1', listing([PX, PY], { pool: false, ...at('1.0.0'), strict: true })),
      hosts: [],
      own: [PX, PY],
      elected: true,
    },
    // As above, but the map serves p/x at 1.0.0, the tag a's root sets as serving build: p/x's own election would
    // pick b's 2.1.0, which r1's `^2.0.0` accepts.
    "a rejected file of its own external at the serving build's tag, beside a specifier the map lacks":
      {
        init: [
          entry('a', flat(P, '1.0.0', '~1.0.0'), flat(PX, '1.0.0', '~1.0.0')),
          entry('b', flat(PX, '2.1.0', '~2.1.0')),
        ],
        load: entry(
          'r1',
          flat(PX, '2.0.0', '^2.0.0', { strict: true }),
          flat(PY, '2.0.0', '~2.0.0')
        ),
        hosts: [],
        own: [PX, PY],
      },
  };
  for (const [name, c] of Object.entries(loads))
    for (const strict of [true, false])
      it(`runs ${name} from its own build, silently, as a cold init does (strict: ${strict})`, async () => {
        const [atInit, atLoad] = [await cold(c, strict), await loaded(c, strict)];
        for (const outcome of [atInit, atLoad]) {
          if ('threw' in outcome) throw new Error(outcome.threw);
          if (c.elected)
            for (const specifier of c.own)
              expect(resolve(outcome.map, specifier, 'http://r1/expose.js')).toBe(
                `http://r1/${file(specifier)}`
              );
          else ownBuild(outcome.map, c.own);
          expect(outcome.faults).toEqual({});
          expect(outcome.logged).toEqual([]);
        }
      });

  const refusals: Record<string, Shape> = {
    // v5 shape of r1's flat p/x and p/y: one `p` record (strict, as p/x's metadata, the row's subject). p/x is now
    // in r1's own external, which h serves at a tag it rejects, so determine refuses it as it refuses the dense copy
    // below, though r1 ships a specifier the map lacks. 4.x ran r1 from its own build, silently.
    'a rejected file at the serving tag of a remote that ships a specifier the map lacks': {
      init: [entry('h', flat(P, '2.0.0', '^2.0.0', { with: [PX] }))],
      load: entry('r1', listing([PX, PY], { pool: false, ...at('1.0.0'), strict: true })),
      hosts: ['h'],
    },
    // determine refuses these at init: the rejected file is in the strict copy's own external.
    'a dense copy whose root the map serves at a tag it rejects, though it ships a specifier the map lacks':
      {
        init: [entry('h', flat(P, '1.0.0', '^1.0.0'))],
        load: entry('r1', flat(P, '1.1.0', '~1.1.0', { strict: true, with: [PX] })),
        hosts: ['h'],
      },
    'a flat secondary the map serves at a tag it rejects': {
      init: [entry('h', flat(P, '1.0.0', '^1.0.0'), flat(PX, '1.0.0', '^1.0.0'))],
      load: entry('r1', flat(P, '1.0.0', '^1.0.0'), flat(PX, '2.0.0', '^2.0.0', { strict: true })),
      hosts: ['h'],
    },
    // decide-serving-builds refuses it: r1 would otherwise run p/x from h, at the serving tag.
    'a rejected file at the serving tag of a remote the map otherwise serves whole': {
      init: [entry('h', flat(P, '2.0.0', '^2.0.0', { with: [PX] }))],
      load: entry('r1', flat(PX, '1.0.0', '~1.0.0', { strict: true })),
      hosts: ['h'],
    },
    // determine elects the newest tag for p/x, which r1 rejects, whatever r1 ships beside it.
    'a rejected file of its own external at the newest tag, under latestSharedExternal': {
      init: [entry('a', flat(P, '2.0.0', '^2.0.0'), flat(PX, '2.0.0', '^2.0.0'))],
      load: entry('r1', flat(PX, '1.0.0', '~1.0.0', { strict: true }), flat(PY, '1.0.0', '~1.0.0')),
      hosts: [],
      latest: true,
    },
    // No host and two strict copies that reject each other's tag: determine refuses whichever tag it elects,
    // although r1 ships p/x, which a lacks (tester-b-4, a real Angular page).
    'a rejected file of its own external where no tag pleases every strict copy': {
      init: [entry('a', flat(P, '2.2.0', '~2.2.0', { strict: true }))],
      load: entry('r1', flat(P, '2.1.0', '~2.1.0', { strict: true, with: [PX] })),
      hosts: [],
    },
    // The pool refuses any strict rejection.
    'a pooled copy, at a tag other than the serving tag': {
      init: [
        entry(
          'h',
          shared(CORE, { version: '1.0.0', range: '^1.0.0' }),
          shared(SUB, { version: '2.0.0', range: '^2.0.0' })
        ),
      ],
      load: entry(
        'r1',
        shared(CORE, { version: '1.0.0', range: '~1.0.0', strict: true, entrypoints: [SUB] })
      ),
      hosts: ['h'],
    },
  };
  for (const [name, c] of Object.entries(refusals))
    it(`refuses ${name}, as a cold init does`, async () => {
      expect(await cold(c, true)).toEqual({ threw: expect.stringContaining('NFError') });
      expect(await loaded(c, true)).toEqual({ threw: "NFError: Could not process remote 'r1'" });
    });

  // A pooled dense copy rejected on its secondary: the old text named the copy's package and the host's range.
  it("names the rejected specifier at the tag the map serves it and the loading copy's range", async () => {
    const p = portfolio(
      {},
      {
        storage: `nf-no-stitching-${storage++}`,
        realRepositories: true,
        assertNoTear: false,
        hosts: ['h'],
      }
    );
    await p.runInit([
      entry(
        'h',
        shared(CORE, { version: '1.0.0', range: '^1.0.0' }),
        shared(SUB, { version: '2.0.0', range: '^2.0.0' })
      ),
    ]);
    await p.runDynamic(
      entry(
        'r1',
        shared(CORE, { version: '1.0.0', range: '~1.0.0', strict: true, entrypoints: [SUB] })
      )
    );
    expect(p.config.log.warn).toHaveBeenCalledWith(
      8,
      "[__GLOBAL__][r1] @fw/core/sub@1.0.0 Is not compatible with existing @fw/core/sub@2.0.0 requiredRange '~1.0.0'"
    );
  });
});
