import { test as base, expect, type Browser, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { join, resolve } from 'node:path';
import type { ImportMap, NFImportGraph, RemoteEntry, SharedExternals } from 'lib/core/1.domain';
import { compile, startServer, MANIFEST_URL, PAGE_HOST, type Harness } from './server';
import type { BootOptions, Session } from './boot';
import { labelSharedInfoByNpmScope } from 'lib/testing/pooling/label-by-npm-scope';
import { type GroupTear, tearsByPool } from 'lib/testing/pooling/no-tear';
import { readStored } from 'lib/testing/stored-state';

/**
 * The test fixture. `nf.init` is one page load: the browser fetches the manifest and the remote
 * entries over HTTP, the library builds an import map and installs it in the document, and the
 * assertions below read that document — never an intercepted callback.
 */

const HERE = __dirname;

const bundle = async (entry: string, format: 'iife' | 'esm') => {
  const out = await build({
    entryPoints: [resolve(HERE, entry)],
    bundle: true,
    write: false,
    format,
    platform: 'browser',
    target: 'chrome120',
    alias: { lib: resolve(HERE, '../../src/lib') },
  });
  return out.outputFiles[0]!.text;
};

export type InitOptions = Omit<BootOptions, 'host' | 'manifestUrl'> & {
  /**
   * Label every unlabelled scoped external with its npm scope before serving, as the build does by default
   * (see `labelSharedInfoByNpmScope`). `false` serves the entries exactly as written: explicit labels only.
   */
  pooling?: boolean;
  /** Served as the host remote entry and left out of the manifest. */
  hostEntry?: RemoteEntry;
  /** Fetchable but not listed in the manifest — the dynamic path loads these by URL. */
  unlisted?: RemoteEntry[];
  /** Listed in the manifest but a 404, until a test passes them to `harness.add`. */
  down?: RemoteEntry[];
  manifestFromUrl?: boolean;
  /** With `shim`: es-module-shims' `mapOverrides`, on by default. Off, a later map cannot replace a mapped key. */
  mapOverrides?: boolean;
  /** Native only: the page enforces an Integrity-Policy, so a module without a hash is blocked. */
  policy?: boolean;
};

export type Loaded = { remote: string; seen: Record<string, string> };

export type PreloadLink = { rel: string; href: string; head: boolean; afterMap: boolean };

export type Copy = {
  id: string;
  from: string;
  pkg: string;
  version: string;
  entrypoint: string;
  url: string;
  /** Per peer specifier this copy imports, the build it bound to. Empty unless `dep` declared `peers`. */
  boundTo: Record<string, string>;
};

export type Tear = GroupTear;

export type Federation = {
  /** Serve these entries and run a full init over a manifest containing them. One page load. */
  init: (remotes: RemoteEntry[], opts?: InitOptions) => Promise<void>;
  /**
   * Serve these entries and boot the page through `src/scripts/quickstart.ts` instead of the e2e boot;
   * resolves once it emitted `orch.init-ready` on `__NF_BUS__`. The page then has only `window.loadRemoteModule`.
   */
  quickstart: (remotes: RemoteEntry[]) => Promise<void>;
  /** Load a remote at runtime, after the map is committed (needs `shim: true` to be observable). */
  initRemoteEntry: (url: string) => Promise<void>;

  /** The import map currently in the document; on the dynamic path, the additive delta. */
  map: () => Promise<ImportMap>;
  /** Every map the document carries, in commit order. */
  maps: () => Promise<ImportMap[]>;

  /** Load a remote's exposed module, which statically imports every entrypoint it declares. */
  load: (remoteName: string, exposedModule?: string) => Promise<Loaded>;
  /** `preloadRemoteModule`. */
  preload: (remoteName: string, exposedModule?: string) => Promise<void>;
  /** Load the exposed module and import its lazy chunks; returns the `__id` of each. */
  lazy: (remoteName: string, exposedModule?: string) => Promise<string[]>;
  loadAll: () => Promise<Record<string, Loaded>>;
  /** What `specifier` resolves to for code served from `scopeUrl`. */
  resolve: (specifier: string, scopeUrl: string) => Promise<string>;

  /** Externals the page actually evaluated: one entry per copy, in evaluation order. */
  copies: () => Promise<Copy[]>;
  /** Distinct builds of `pkg` the page instantiated, e.g. `['mfe1|@angular/core@22.1.0']`. */
  buildsOf: (pkg: string) => Promise<string[]>;
  /**
   * Per copy that declared `peers`, what those imports really bound to — the hop below `load()`'s
   * `seen`, which only reports a consumer's own top-level resolution.
   */
  bindings: () => Promise<Record<string, Record<string, string>>>;
  /** External files the browser really downloaded since the last init — the cost, measured. */
  downloads: () => string[];
  /** Remote entries the browser really fetched since the last init. */
  fetches: () => string[];
  /** Chunk files the browser really downloaded since the last init. */
  chunkLoads: () => string[];
  /** Every URL the browser requested since the last init, in order, repeats included. */
  requests: () => string[];
  links: () => Promise<PreloadLink[]>;
  /** What `loadImportGraph` returns, called as a devtool does. */
  graph: (namespace?: string) => Promise<NFImportGraph>;
  /** Per file of a remote with an `importGraph` that ran: its `[static, dynamic]` imports as the browser resolves them. */
  resolved: () => Promise<Record<string, [string[], string[]]>>;

  warns: () => Promise<string[]>;
  debugs: () => Promise<string[]>;
  errors: () => Promise<string[]>;
  /**
   * Every remote the stored record keeps off an elected build, read live from the last init's namespace,
   * so verdicts a later `initRemoteEntry` writes are included: `<remote> incompatible`, `<remote>
   * uncovered` or `<remote> conflict` per `poolCause`, `<remote> subpool <build>` per `servedBy`, which stores no cause. A
   * subpool's own build names itself and is listed too (`<build> subpool <build>`): the record cannot
   * tell a build that missed round 1 from one that only keeps its subpool for others, and both run off
   * the elected build. The warn sentences are for humans; this never parses them.
   */
  islands: () => Promise<string[]>;
  /** Storage keys written during the last init — empty means the init decided nothing new. */
  writes: () => Promise<string[]>;
  /**
   * The no-tear oracle (`lib/testing/pooling/no-tear`) per stored pool, and per npm package outside any
   * pool, run on every map the document carries and the members as stored. Only torn groups are listed:
   * `[]` is the coherent page.
   */
  tears: (namespace?: string) => Promise<Tear[]>;
  /** The committed shared-externals record, straight out of the browser's sessionStorage. */
  store: (namespace?: string) => Promise<SharedExternals>;
};

type Worker = { harness: Harness; boot: string; quickstart: string };

const call = <T>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ([m, a]) =>
      (
        globalThis as unknown as {
          __nfe2e: Record<string, (...x: unknown[]) => Promise<unknown>>;
        }
      ).__nfe2e[m as string]!(...(a as unknown[])),
    [method, args] as [string, unknown[]]
  ) as Promise<T>;

export const test = base.extend<{ nf: Federation }, Worker>({
  boot: [async ({}, use) => use(await bundle('boot.ts', 'iife')), { scope: 'worker' }],
  quickstart: [
    async ({}, use) => use(await bundle('../../src/scripts/quickstart.ts', 'esm')),
    { scope: 'worker' },
  ],

  harness: [
    async ({ boot, quickstart }, use) => {
      const harness = await startServer(boot, quickstart);
      await use(harness);
      await harness.close();
    },
    { scope: 'worker' },
  ],

  // Every hostname resolves to the harness, so `http://mfe1/` is a real origin that it serves.
  browser: [
    async ({ playwright, harness }, use) => {
      const browser: Browser = await playwright.chromium.launch({
        args: [`--host-resolver-rules=MAP * 127.0.0.1:${harness.port}`],
      });
      await use(browser);
      await browser.close();
    },
    { scope: 'worker' },
  ],

  nf: async ({ page, harness }, use, testInfo) => {
    harness.requests.length = 0;
    let shim = false;
    let listed: RemoteEntry[] = [];
    let storedIn = 'e2e';
    let hosts: string[] = [];
    // Network accounting is per init, so a warm init can assert it fetched nothing.
    let mark = 0;
    let booted = false;

    const boot = async (remotes: RemoteEntry[], opts: InitOptions) => {
      const {
        hostEntry,
        unlisted,
        down = [],
        manifestFromUrl,
        pooling = true,
        mapOverrides = true,
        policy = false,
        ...bootOptions
      } = opts;
      const built = (entry: RemoteEntry): RemoteEntry =>
        pooling && entry.shared
          ? { ...entry, shared: labelSharedInfoByNpmScope(entry.shared) }
          : entry;
      shim = opts.shim ?? false;
      listed = remotes;
      storedIn = opts.namespace ?? 'e2e';
      hosts = hostEntry ? [hostEntry.name] : [];
      mark = harness.requests.length;
      booted = true;
      harness.serve(compile([...remotes, ...(hostEntry ? [hostEntry] : [])].map(built)));
      if (unlisted?.length) harness.add(unlisted.map(built));

      await page.goto(
        `http://${PAGE_HOST}/${shim ? `?shim=1${mapOverrides ? '' : '&overrides=0'}` : policy ? '?policy' : ''}`
      );
      if (shim)
        await page.waitForFunction(
          () => typeof (globalThis as { importShim?: unknown }).importShim === 'function'
        );

      return [
        Object.fromEntries([...remotes, ...down].map(r => [r.name, r.url])),
        {
          ...bootOptions,
          ...(hostEntry ? { host: hostEntry.url } : {}),
          ...(manifestFromUrl ? { manifestUrl: MANIFEST_URL } : {}),
        } satisfies BootOptions,
      ] as const;
    };

    const session = () => call<Session>(page, 'session');
    const stored = async (namespace: string) => {
      const storage = await call<Record<string, string>>(page, 'storage');
      return readStored({ get: key => storage[`${namespace}.${key}`] });
    };

    const nf: Federation = {
      init: async (remotes, opts = {}) => {
        await call(page, 'init', ...(await boot(remotes, opts)));
      },

      quickstart: async remotes => {
        listed = remotes;
        mark = harness.requests.length;
        harness.serve(compile(remotes));
        await page.goto(`http://${PAGE_HOST}/?quickstart`);
        await page.waitForFunction(() =>
          (globalThis as { __emitted?: string[] }).__emitted?.includes('orch.init-ready')
        );
      },

      initRemoteEntry: async url => {
        await call(page, 'initRemoteEntry', url);
      },

      maps: () => call<ImportMap[]>(page, 'maps', shim),
      map: async () => {
        const maps = await call<ImportMap[]>(page, 'maps', shim);
        return maps[maps.length - 1]!;
      },

      load: (remoteName, exposedModule = './comp') =>
        call<Loaded>(page, 'load', remoteName, exposedModule),
      preload: (remoteName, exposedModule = './comp') =>
        call<void>(page, 'preload', remoteName, exposedModule),
      lazy: (remoteName, exposedModule = './comp') =>
        call<string[]>(page, 'lazy', remoteName, exposedModule),
      loadAll: async () => {
        const loaded: Record<string, Loaded> = {};
        for (const entry of listed)
          loaded[entry.name] = await nf.load(entry.name, entry.exposes![0]!.key);
        return loaded;
      },
      resolve: (specifier, scopeUrl) => call<string>(page, 'resolve', specifier, scopeUrl, shim),

      copies: () => call<Copy[]>(page, 'copies'),
      buildsOf: async pkg => [
        ...new Set((await nf.copies()).filter(c => c.pkg === pkg).map(c => c.id)),
      ],
      bindings: async () =>
        Object.fromEntries(
          (await nf.copies())
            .filter(copy => Object.keys(copy.boundTo ?? {}).length > 0)
            .map(copy => [copy.id, copy.boundTo])
        ),
      downloads: () =>
        harness.requests
          .slice(mark)
          .filter(r => r.kind === 'external')
          .map(r => r.url),
      fetches: () =>
        harness.requests
          .slice(mark)
          .filter(r => r.kind === 'entry')
          .map(r => r.url),
      chunkLoads: () =>
        harness.requests
          .slice(mark)
          .filter(r => r.kind === 'chunk')
          .map(r => r.url),
      requests: () => harness.requests.slice(mark).map(r => r.url),
      links: () => call<PreloadLink[]>(page, 'links'),
      graph: (namespace = 'e2e') => call<NFImportGraph>(page, 'graph', namespace),
      resolved: () => call(page, 'resolved'),

      warns: async () => (await session()).warns,
      debugs: async () => (await session()).debugs,
      errors: async () => (await session()).errors,
      writes: async () => (await session()).writes,

      islands: async () => {
        const islands = new Set<string>();
        for (const externals of Object.values(await nf.store(storedIn)))
          for (const external of Object.values(externals))
            for (const version of external.versions)
              for (const remote of version.remotes) {
                if (remote.poolCause) islands.add(`${remote.name} ${remote.poolCause}`);
                if (remote.servedBy) islands.add(`${remote.name} subpool ${remote.servedBy}`);
              }
        return [...islands].sort();
      },

      tears: async (namespace = storedIn) => {
        const { remotes } = await stored(namespace);
        const scopeUrls = Object.fromEntries(
          Object.entries(remotes ?? {}).map(([name, info]) => [name, info.scopeUrl])
        );
        const importMap = merge(await nf.maps());
        return tearsByPool({ importMap, externals: await nf.store(namespace), scopeUrls, hosts });
      },

      store: async (namespace = 'e2e') =>
        (await stored(namespace)).shared ?? ({} as SharedExternals),
    };

    await use(nf);

    // Every pooling spec holds its last page to the no-tear oracle, whatever it asserts itself.
    if (booted && testInfo.status === 'passed' && testInfo.file.includes(join('e2e', 'pooling')))
      expect(await nf.tears()).toEqual([]);
  },
});

export { expect };

// The maps a document carries, as the browser combines them: a key an earlier map set is never replaced.
const merge = (maps: ImportMap[]): ImportMap => {
  const merged: ImportMap = { imports: {}, scopes: {} };
  for (const map of maps) {
    merged.imports = { ...map.imports, ...merged.imports };
    for (const [scope, entries] of Object.entries(map.scopes ?? {}))
      merged.scopes![scope] = { ...entries, ...merged.scopes![scope] };
  }
  return merged;
};

/** Tags of every version of each member that is still globally shared, per the committed store. */
export const sharedTags = (
  store: SharedExternals,
  scope = '__GLOBAL__'
): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(store[scope] ?? {}).map(([name, external]) => [
      name,
      external.versions.filter(v => v.action === 'share').map(v => v.tag),
    ])
  );

/** `tag:action` per stored version, the shape most persistence assertions want. */
export const storedActions = (
  store: SharedExternals,
  member: string,
  scope = '__GLOBAL__'
): string[] => (store[scope]?.[member]?.versions ?? []).map(v => `${v.tag}:${v.action}`);
