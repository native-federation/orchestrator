import fc from 'fast-check';
import type { ImportMap, RemoteEntry } from 'lib/core/1.domain';
import { initFederation } from 'lib/core/init-federation';
import { globalThisStorageEntry } from 'lib/core/4.config/storage';
import { createGetShared } from 'lib/module-federation/get-shared';
import {
  extraRemotesArbitrary,
  hostOf,
  portfolioArbitrary,
  redeployArbitrary,
  redeployedEntries,
  toRemoteEntries,
  toRemoteEntry,
  type PortfolioSpec,
  type Redeploy,
  type RemoteSpec,
} from 'lib/testing/pooling/generate-portfolio';
import { emittedUrls } from 'lib/testing/pooling/no-tear';
import { lenient, run, TIMEOUT } from 'lib/testing/pooling/property-harness';

type Row = NonNullable<RemoteEntry['chunks']>[string];
const FLAWS = [
  'none',
  'noChunks',
  'loneRows',
  'ghost',
  'ghostTwin',
  'noPackages',
  'bareExposed',
  'exposedEntry',
  'eagerEntry',
  'exposesEntry',
  'twinEntry',
  'scoped',
  'bare',
  'noHashes',
] as const;
type Flaw = (typeof FLAWS)[number];
type Shape = { rows: number; flaws: Flaw[]; pick: number };

// What was really built together, whether or not the published rows say so.
const builds = new Map<string, { packages: string[]; files: string[] }[]>();

function build(entry: RemoteEntry, { rows, flaws, pick }: Shape): RemoteEntry {
  const e = structuredClone(entry) as RemoteEntry;
  if (flaws.includes('scoped') && e.shared.length)
    e.shared[pick % e.shared.length]!.singleton = false;
  const n = Math.max(
    1,
    flaws.includes('loneRows') ? e.shared.length : Math.min(rows, e.shared.length)
  );
  const parts = Array.from({ length: e.shared.length ? n : 0 }, (_, i) =>
    e.shared.filter((_, j) => j % n === i)
  );
  const entryOf = (i: number) => Object.values(e.shared[i % e.shared.length]!.entries)[0]!;
  // Equal bytes: two builds write one file.
  if ((flaws.includes('twinEntry') || flaws.includes('ghostTwin')) && n > 1)
    for (const s of [parts[0]![0]!, parts[1]![0]!])
      s.entries[Object.keys(s.entries)[0]!] = 'twin.js';
  const some = e.shared.length ? entryOf(pick) : 'x.js';
  e.exposes = [
    { key: './x', outFileName: 'x.js' },
    ...(flaws.includes('exposedEntry') ? [{ key: './same', outFileName: some }] : []),
  ];
  const chunks: Record<string, Row> = {
    exposed: flaws.includes('bareExposed')
      ? {}
      : { exposes: { './x': ['xs.js', ...(flaws.includes('exposesEntry') ? [some] : [])] } },
  };
  const real = parts.map((part, i) => ({
    packages: part.map(s => s.packageName),
    files: [
      ...part.flatMap(s => Object.values(s.entries)),
      ...(flaws.includes('loneRows') ? [] : [`eager-${i}.js`, `lazy-${i}.js`, 'both.js']),
    ],
  }));
  if (!flaws.includes('loneRows'))
    parts.forEach((part, i) => {
      chunks[`b${i}`] = {
        packages: part.map(s => s.packageName),
        eager: [`eager-${i}.js`],
        other: [`lazy-${i}.js`],
      };
    });
  const last = chunks[`b${n - 1}`];
  if (flaws.includes('ghostTwin')) chunks['b0']?.packages!.push('gone');
  if (last && flaws.includes('ghost')) last.packages!.push('gone');
  if (flaws.includes('noPackages')) chunks['anonymous'] = { other: ['anonymous.js'] };
  if (chunks['b0'] && flaws.includes('eagerEntry')) chunks['b0'].eager!.push(some);
  if (!flaws.includes('noChunks')) e.chunks = chunks;
  const files = [
    ...new Set([
      ...real.flatMap(b => b.files),
      'x.js',
      'xs.js',
      'x-lazy.js',
      some,
      ...(flaws.includes('noPackages') ? ['anonymous.js'] : []),
    ]),
  ];
  if (flaws.includes('bare'))
    e.chunkImports = Object.fromEntries(
      files.filter(f => /^(eager|lazy|both)/.test(f)).map(f => [`#${f}`, f])
    );
  if (!flaws.includes('noHashes'))
    e.integrity = Object.fromEntries(files.map(f => [f, `sha384-${e.url}${f}`]));
  builds.set(e.url, real);
  return e;
}

const at0 = (maps: number, on: number) => `${maps} maps, ${on} remotes`;
const at = (e: RemoteEntry, file: string) => new URL(file, e.url).href;

// Every module the page can fetch from `starts`. A build reaches its own files by path, and each name its remote shares
// through any map the page got, whichever of two maps the runtime prefers. A file two builds write is one URL, but it
// was built with each, so what it reaches depends on the package it was asked for as (`undefined`: an exposed module).
function reachable(
  entries: RemoteEntry[],
  maps: ImportMap[],
  starts: Iterable<readonly [string, string?]>
): Set<string> {
  const seen = new Set<string>();
  const todo: (readonly [string, string?])[] = [];
  const go = (url: string, spec?: string) => {
    const key = `${url} ${spec}`;
    if (!seen.has(key)) {
      seen.add(key);
      todo.push([url, spec]);
    }
  };
  for (const [url, spec] of starts) go(url, spec);
  for (let next = todo.pop(); next; next = todo.pop()) {
    const [url, spec] = next;
    for (const e of entries) {
      const scope = new URL('./', e.url).href;
      if (!url.startsWith(scope)) continue;
      const owner = e.shared.find(
        s => spec !== undefined && spec in s.entries && at(e, s.entries[spec]!) === url
      );
      if (owner)
        for (const f of builds.get(e.url)!.find(b => b.packages.includes(owner.packageName))!.files)
          go(at(e, f));
      for (const map of maps)
        for (const name of e.shared.flatMap(s => Object.keys(s.entries))) {
          const t = map.imports[name];
          if (t) go(t, name);
          for (const [s, m] of Object.entries(map.scopes ?? {}))
            if (url.startsWith(s) && m[name]) go(m[name]!, name);
        }
    }
  }
  return new Set([...seen].map(key => key.split(' ')[0]!));
}

// The rule in native-federation-core's docs/contract.md, "To leave out hashes", for the names the maps
// take from this remote.
function mustKeep(e: RemoteEntry, targets: Set<string>): Set<string> {
  const files = Object.keys(e.integrity ?? {});
  if (!e.chunks) return new Set(files);
  const rows = Object.values(e.chunks);
  const names = new Set(e.shared.map(s => s.packageName));
  const listed = rows.filter(r => r.packages);
  const all = [
    ...listed.map(r => ({ packages: r.packages!, other: r.other ?? [] })),
    ...[...names]
      .filter(p => !listed.some(r => r.packages!.includes(p)))
      .map(p => ({ packages: [p], other: [] as string[] })),
  ];
  const entriesOf = (p: string) =>
    e.shared.filter(s => s.packageName === p).flatMap(s => Object.values(s.entries));
  const taken = (p: string) =>
    e.shared.some(
      s =>
        s.packageName === p &&
        Object.entries(s.entries).some(([name, f]) => targets.has(`${name} ${at(e, f)}`))
    );
  const inUse = (r: { packages: string[] }) => r.packages.some(p => !names.has(p) || taken(p));
  const drop = new Set(
    all.filter(r => !inUse(r)).flatMap(r => [...r.other, ...r.packages.flatMap(entriesOf)])
  );
  for (const f of [
    ...e.exposes.map(x => x.outFileName),
    ...rows.flatMap(r => [...(r.eager ?? []), ...Object.values(r.exposes ?? {}).flat()]),
    ...all.filter(inUse).flatMap(r => [...r.other, ...r.packages.flatMap(entriesOf)]),
  ])
    drop.delete(f);
  return new Set(files.filter(f => !drop.has(f)));
}

const filesOfTwoBuilds = (e: RemoteEntry): Set<string> => {
  const files = builds.get(e.url)!.flatMap(b => [...new Set(b.files)]);
  return new Set(files.filter((f, i) => files.indexOf(f) !== i).map(f => at(e, f)));
};

// Loading the second remote merges packages the strict scope served apart, and getShared then offers copies no map serves.
const STRICT_MERGE = [
  {
    poolSizes: [5],
    strict: false,
    host: null,
    shareScope: 'strict',
    remotes: [
      {
        pools: [
          {
            major: 1,
            minor: 2,
            patch: 1,
            members: [null, 'sub', null, 'root+sub', 'root'],
            range: 'caret',
          },
        ],
        strictVersion: true,
        extra: 0,
        extraRange: 'tilde',
        dense: true,
      },
      {
        pools: [
          {
            major: 1,
            minor: 0,
            patch: 0,
            members: ['root', 'root+sub', 'sub', 'root', 'root+sub'],
            range: 'caret',
          },
        ],
        strictVersion: true,
        extra: 0,
        extraRange: 'tilde',
        dense: true,
      },
      {
        pools: [
          {
            major: 1,
            minor: 1,
            patch: 1,
            members: [null, 'root', 'root', 'root+sub', 'root'],
            range: 'tilde',
          },
        ],
        strictVersion: false,
        extra: 1,
        extraRange: 'tilde',
        dense: true,
      },
      { pools: [null], strictVersion: false, extra: 1, extraRange: 'tilde', dense: false },
      {
        pools: [
          {
            major: 1,
            minor: 0,
            patch: 0,
            members: ['root+sub', null, 'root+sub', 'root', 'sub'],
            range: 'drift',
          },
        ],
        strictVersion: true,
        extra: 0,
        extraRange: 'tilde',
        dense: true,
      },
    ],
  },
  [
    {
      pools: [
        {
          major: 1,
          minor: 2,
          patch: 1,
          members: ['sub', null, null, 'sub', 'sub'],
          range: 'caret',
        },
      ],
      strictVersion: true,
      extra: 0,
    },
    {
      pools: [
        { major: 0, minor: 0, patch: 0, members: [null, null, 'sub', null, null], range: 'caret' },
      ],
      strictVersion: false,
      extra: null,
    },
  ],
  [3],
] as unknown as [PortfolioSpec, RemoteSpec[], number[]];

const stats = { left: 0, offMap: 0 };
let namespaces = 0;

async function visit(
  spec: PortfolioSpec,
  extras: RemoteSpec[],
  shapes: Shape[],
  redeploys: Redeploy[],
  fail: boolean,
  together: boolean,
  exact: boolean
) {
  const shape = (i: number) => shapes[i % shapes.length]!;
  const entries = toRemoteEntries(spec).map((e, i) => build(e, shape(i)));
  const host = entries.find(e => e.name === hostOf(spec));
  const later = extras.map((x, i) =>
    build(toRemoteEntry(x, entries.length + i, 0, spec.shareScope), shape(entries.length + i))
  );
  const again = redeployedEntries(spec, redeploys).map((e, i) => build(e, shape(i)));
  const known = [...entries, ...later, ...again];
  vi.stubGlobal('fetch', async (url: unknown) => {
    const { remoteEntryUrl: _, ...doc } = known.find(e => e.url === url)!;
    return { ok: true, json: async () => structuredClone(doc) } as Response;
  });
  const storageNamespace = `integrity-rule-${namespaces++}`;
  let opened: string[] = [];
  let broken = false;
  const open = (maps: ImportMap[], remotes: RemoteEntry[], h?: RemoteEntry) =>
    initFederation(Object.fromEntries(remotes.filter(e => e !== h).map(e => [e.name, e.url])), {
      storage: globalThisStorageEntry,
      storageNamespace,
      logger: { debug: () => {}, warn: () => {}, error: () => {} },
      profile: {
        latestSharedExternal: spec.latestSharedExternal ?? false,
        overrideCachedRemotes: 'init-only',
        overrideCachedRemotesIfURLMatches: false,
      } as never,
      setImportMapFn: map => {
        if (broken) throw new Error('no map');
        maps.push(structuredClone(map));
        return Promise.resolve(map);
      },
      loadModuleFn: async url => (opened.push(url), {}),
      ...(h ? { hostRemoteEntry: { name: h.name, url: h.url } } : {}),
    });
  const check = async (
    fed: Awaited<ReturnType<typeof open>>,
    maps: ImportMap[],
    on: RemoteEntry[],
    fresh: boolean
  ) => {
    // A later map only adds: natively the first of two rows wins.
    const rows = Object.assign({}, ...maps.map(m => m.integrity ?? {}).reverse()) as Record<
      string,
      string
    >;
    const targets = new Set(
      maps.flatMap(m =>
        [m.imports, ...Object.values(m.scopes ?? {})].flatMap(i =>
          Object.entries(i).map(([k, u]) => `${k} ${u}`)
        )
      )
    );
    const mapped = new Set(maps.flatMap(m => [...emittedUrls(m)]));
    opened = [];
    const live = on.filter(e => fed.adapters.remoteInfoRepo.contains(e.name));
    for (const e of live) for (const x of e.exposes) await fed.loadRemoteModule(e.name, x.key);
    const starts: (readonly [string, string?])[] = opened.map(url => [url]);
    for (const [name, offers] of Object.entries(createGetShared(fed.adapters)()))
      for (const o of offers) {
        await o.get();
        starts.push([opened.at(-1)!, name]);
      }
    stats.offMap += opened.filter(u => !mapped.has(u)).length;
    const hashOf = new Map(
      on.flatMap(e => Object.entries(e.integrity ?? {}).map(([f, h]) => [at(e, f), h] as const))
    );
    for (const url of reachable(on, maps, starts))
      if (hashOf.has(url))
        expect([at0(maps.length, on.length), url, rows[url]]).toEqual([
          at0(maps.length, on.length),
          url,
          hashOf.get(url),
        ]);
    // Nothing the contract asks to keep is missing, and on a fresh page nothing else is there.
    for (const e of on) {
      const keep = [...mustKeep(e, targets)].map(f => at(e, f)).sort();
      const have = Object.keys(e.integrity ?? {})
        .map(f => at(e, f))
        .filter(u => rows[u])
        .sort();
      expect(have).toEqual(expect.arrayContaining(keep));
      // `cached` also marks a few copies a named scope ends up not mapping: more hashes, never fewer.
      // So does a file that two unused builds write.
      if (fresh && exact && maps.length === 1) {
        const twice = filesOfTwoBuilds(e);
        expect([e.name, have.filter(u => !twice.has(u))]).toEqual([
          e.name,
          keep.filter(u => !twice.has(u)),
        ]);
      }
      stats.left += Object.keys(e.integrity ?? {}).length - have.length;
    }
  };

  const maps: ImportMap[] = [];
  const page = await open(maps, entries, host);
  await check(page, maps, entries, true);
  const loaded = [...entries];
  if (fail && later[0]) {
    broken = true;
    await page.initRemoteEntry(later[0].url, later[0].name).catch(() => {});
    broken = false;
  }
  const load = async (e: RemoteEntry) => page.initRemoteEntry(e.url, e.name);
  if (together) {
    await Promise.all(later.map(load));
    loaded.push(...later);
    await check(page, maps, loaded, true);
  } else
    for (const e of later) {
      await load(e);
      loaded.push(e);
      await check(page, maps, loaded, true);
    }
  const warm: ImportMap[] = [];
  const next = [...again, ...later];
  await check(await open(warm, loaded, host), warm, loaded, false);
  // A second init on the page that has the first one's maps, with some remotes redeployed.
  const second = await open(warm, next, host && again.find(e => e.name === host.name));
  await check(
    second,
    warm,
    [...new Map([...loaded, ...next].map(e => [e.url, e])).values()],
    false
  );
}

const shapeArbitrary: fc.Arbitrary<Shape> = fc.record({
  rows: fc.integer({ min: 1, max: 5 }),
  flaws: fc.uniqueArray(fc.constantFrom(...FLAWS), { maxLength: 3 }),
  pick: fc.nat(20),
});

describe(
  'a page never fetches a file whose hash was left out (property)',
  { timeout: TIMEOUT * 5 },
  () => {
    afterEach(() => vi.unstubAllGlobals());
    // Else the checks above would pass on a map that keeps every hash.
    afterAll(() => expect(stats.left).toBeGreaterThan(0));
    it.each([
      [810, {}],
      [811, { mixedScope: 'team' }],
      [812, { shareScope: 'team' }],
      [813, { shareScope: 'strict' }],
      [814, { mixedScope: 'strict' }],
      [815, { labelNoise: true, siblings: true, latestSharedExternal: true }],
    ])('%s %o', async (offset, options) => {
      const strict = 'strict' === (Object.values(options)[0] as unknown);
      await run(
        offset,
        portfolioArbitrary({ maxRemotes: 7, dense: true, ...options }).chain(spec =>
          fc.tuple(
            fc.constant(lenient(spec)),
            extraRemotesArbitrary(spec),
            fc.array(shapeArbitrary, { minLength: 1, maxLength: 9 }),
            redeployArbitrary(spec),
            fc.boolean(),
            fc.boolean()
          )
        ),
        60,
        async ([spec, extras, shapes, redeploys, fail, together]) =>
          visit(
            spec,
            extras,
            shapes,
            redeploys,
            fail,
            together,
            !Object.values(options).some(v => typeof v === 'string')
          ),
        'shareScope' in options && strict
          ? [
              [
                STRICT_MERGE[0],
                STRICT_MERGE[1],
                [{ rows: 3, flaws: [], pick: 0 }],
                [],
                false,
                false,
              ],
            ]
          : []
      );
      if ('shareScope' in options && strict) expect(stats.offMap).toBeGreaterThan(0);
    });
  }
);
