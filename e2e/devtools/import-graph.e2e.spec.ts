import type { Page } from '@playwright/test';
import type { NFImportGraph, RemoteEntry } from 'lib/core/1.domain';
import { test, expect, type Federation } from '../harness/federation';
import { compile, type Harness } from '../harness/server';
import type { BootApi } from '../harness/boot';
import { dep, remote, SCOPE, withBareChunks, withExposedChunks } from '../harness/portfolio';

/**
 * `loadImportGraph` against the browser itself: every file that ran says, by its own `import.meta.resolve`,
 * where each name it imports leads, and the graph must say the same.
 */
const MODES = {
  native: {},
  shim: { shim: true, mapOverrides: false },
  'shim with mapOverrides': { shim: true, mapOverrides: true },
} as const;

type InPage = { __nfe2e: BootApi };

const GRAPH = 'nf-graph.json';
const withGraph = (entry: RemoteEntry): RemoteEntry => ({ ...entry, importGraph: GRAPH });

// A framework that ships chunks, a package on top of it with a second entry point, and one each remote keeps.
const build = (name: string, folder: string, version: string, o: { req?: string } = {}) =>
  withGraph(
    withExposedChunks(
      remote(name, folder, [
        dep('@fw/core', version, { ...o, chunks: ['chunk-core.js'] }),
        dep('@fw/ui', version, {
          ...o,
          chunks: ['chunk-ui.js'],
          entrypoints: ['/sub'],
          peers: ['@fw/core'],
        }),
        dep('own', version, { singleton: false }),
        dep('named', version, { ...o, shareScope: 'team' }),
      ]),
      ['chunk-app.js'],
      ['chunk-route.js']
    )
  );

const graphRequests = (nf: Federation) => nf.requests().filter(url => url.endsWith(GRAPH));

/** Every line where the graph and the browser differ, and how many lines were compared. */
const compare = async (nf: Federation, graph: NFImportGraph) => {
  const wrong: string[] = [];
  let lines = 0;
  const check = (what: string, got: unknown, want: unknown) => {
    lines++;
    if (got !== want) wrong.push(`${what}: browser ${String(want)}, graph ${String(got)}`);
  };
  for (const [url, [statics, dynamic]] of Object.entries(await nf.resolved())) {
    const file = graph.files[url];
    check(`${url} static`, file?.imports?.static.length, statics.length);
    check(`${url} dynamic`, file?.imports?.dynamic.length, dynamic.length);
    statics.forEach((to, i) => check(`${url} static ${i}`, file?.imports?.static[i], to));
    dynamic.forEach((to, i) => check(`${url} dynamic ${i}`, file?.imports?.dynamic[i], to));
  }
  return { wrong, lines };
};

/** `resolvesTo` against what the remote's own exposed module really got. */
const compareEntries = async (nf: Federation, graph: NFImportGraph, remotes: RemoteEntry[]) => {
  const resolved = await nf.resolved();
  const wrong: string[] = [];
  for (const entry of remotes) {
    const [statics] = resolved[new URL('comp.js', entry.url).href]!;
    const given = new Set(statics);
    for (const file of Object.values(graph.files))
      for (const { specifier, resolvesTo } of (file.remote === entry.name && file.entries) || [])
        if (!given.has(resolvesTo)) wrong.push(`${entry.name} ${specifier}: ${resolvesTo}`);
  }
  return wrong;
};

for (const [mode, options] of Object.entries(MODES))
  test.describe(mode, () => {
    test('six remotes, three of them loaded at runtime, cold and warm', async ({ nf }) => {
      const a = build('a', SCOPE.mfe1, '2.0.0');
      const b = withBareChunks(build('b', SCOPE.mfe2, '2.1.0'));
      const c = build('c', SCOPE.mfe3, '1.0.0');
      const d = withBareChunks(build('d', SCOPE.mfe4, '1.1.0', { req: '~1.1.0' }));
      const e = build('e', SCOPE.mfe5, '2.0.0');
      const f = remote('f', 'http://mfe6/', [dep('late', '3.0.0'), dep('own', '3.0.0')]);
      const all = [a, b, c, d, e];

      for (const _ of ['cold', 'warm']) {
        await nf.init([a, b, c], { ...options, graph: true, unlisted: [d, e, f] });
        for (const { url } of [d, e, f]) await nf.initRemoteEntry(url);
        for (const { name } of all) await nf.lazy(name);
        await nf.load('f');
        expect(graphRequests(nf)).toEqual([]);

        const graph = await nf.graph();
        const { wrong, lines } = await compare(nf, graph);
        expect(wrong).toEqual([]);
        expect(lines).toBeGreaterThan(80);
        expect(await compareEntries(nf, graph, all)).toEqual([]);

        expect(graphRequests(nf).sort()).toEqual(all.map(({ url }) => new URL(GRAPH, url).href));
        expect(graph.remotes).toEqual({
          ...Object.fromEntries(all.map(({ name, url }) => [name, { url }])),
          f: { url: f.url, missing: { reason: 'no-graph' } },
        });
        // Without a graph a remote still says what it ships, and which file it really gets.
        expect(graph.files['http://mfe6/late.js']).toEqual({
          remote: 'f',
          entries: [
            {
              specifier: 'late',
              packageName: 'late',
              version: '3.0.0',
              resolvesTo: 'http://mfe6/late.js',
            },
          ],
        });
        // Every file the page ran is in it.
        const ran = nf.requests().filter(url => /\/\/mfe.*\.js$/.test(url));
        expect(ran.filter(url => !graph.files[url])).toEqual([]);
      }
    });

    // The stored state says b joined a's copy, while the page runs both.
    test('a runtime load in the strict share scope', async ({ nf }) => {
      const strict = (name: string, folder: string) =>
        withGraph(remote(name, folder, [dep('x', '1.0.0', { shareScope: 'strict' })]));
      const [a, b] = [strict('a', SCOPE.mfe1), strict('b', SCOPE.mfe2)];
      await nf.init([a], { ...options, graph: true, unlisted: [b] });
      await nf.load('a');
      await nf.initRemoteEntry(b.url);
      await nf.load('b');

      const graph = await nf.graph();
      expect((await compare(nf, graph)).wrong).toEqual([]);
      expect(graph.files['http://mfe2/comp.js']!.imports!.static).toEqual(['http://mfe2/x.js']);
      expect(graph.files['http://mfe2/x.js']!.entries![0]!.resolvesTo).toBe('http://mfe2/x.js');
    });

    test('folders inside and beside each other', async ({ nf }) => {
      const H = SCOPE.mfe1;
      const listed = [
        build('root', H, '2.0.0'),
        build('one', `${H}app/one/`, '1.0.0'),
        build('one2', `${H}app/one2/`, '3.0.0'),
      ];
      const late = [
        build('deep', `${H}app/one/deep/`, '1.0.0'),
        build('deep2', `${H}app/one2/deep/`, '2.0.0'),
      ];
      await nf.init(listed, { ...options, graph: true, unlisted: late });
      for (const { url } of late) await nf.initRemoteEntry(url);
      for (const { name } of [...listed, ...late]) await nf.lazy(name);

      const graph = await nf.graph();
      const { wrong, lines } = await compare(nf, graph);
      expect(wrong).toEqual([]);
      expect(lines).toBeGreaterThan(80);
      expect(await compareEntries(nf, graph, [...listed, ...late])).toEqual([]);
    });

    test('a relative manifest, after a route change', async ({ nf, page, harness }) => {
      const SHELL = `${SCOPE.host}shell/`;
      const a = build('a', `${SHELL}a/`, '2.0.0');
      const b = build('b', `${SHELL}b/`, '1.0.0');
      const late = build('late', `${SHELL}orders/late/`, '1.0.0');
      await openShell(page, harness, [a, b, late], options);
      await page.evaluate(
        o =>
          (globalThis as unknown as InPage).__nfe2e
            .init({ a: './a/remoteEntry.json', b: './b/remoteEntry.json' }, o)
            .then(() => {}),
        { graph: true, shim: 'shim' in options }
      );
      await runModules(page, [a, b]);
      await page.evaluate(() => history.pushState({}, '', '/shell/orders/12'));
      // The shim keeps the base url the page started with, so there this remote's files can't run at all.
      const loaded = mode === 'native' ? [a, b, late] : [a, b];
      if (mode === 'native') {
        await nf.initRemoteEntry('./late/remoteEntry.json');
        await runModules(page, [late]);
        await page.evaluate(() => history.pushState({}, '', '/shell/orders/12/lines/edit'));
      }

      const graph = await nf.graph();
      const { wrong, lines } = await compare(nf, graph);
      expect(wrong).toEqual([]);
      expect(lines).toBeGreaterThan(30);
      expect(await compareEntries(nf, graph, loaded)).toEqual([]);
      expect(graph.remotes).toEqual(
        Object.fromEntries(loaded.map(({ name, url }) => [name, { url }]))
      );
    });
  });

const openShell = async (
  page: Page,
  harness: Harness,
  remotes: RemoteEntry[],
  options: { shim?: boolean; mapOverrides?: boolean }
) => {
  harness.serve(compile(remotes));
  const query = options.shim ? `?shim=1${options.mapOverrides ? '' : '&overrides=0'}` : '';
  await page.goto(`${SCOPE.host}shell/${query}`);
  if (options.shim)
    await page.waitForFunction(
      () => typeof (globalThis as { importShim?: unknown }).importShim === 'function'
    );
};

// `loadRemoteModule` takes a relative url from its own script, not from the page, so this imports the file itself.
const runModules = (page: Page, remotes: RemoteEntry[]) =>
  page.evaluate(
    async urls => {
      const { importShim } = globalThis as { importShim?: (url: string) => Promise<unknown> };
      for (const url of urls) await (importShim ? importShim(url) : import(url));
    },
    remotes.map(({ url }) => new URL('comp.js', url).href)
  );

test('the quickstart includes the loader', async ({ nf, page }) => {
  await nf.quickstart([
    withGraph(remote('a', SCOPE.mfe1, [dep('x', '1.0.0')])),
    remote('b', SCOPE.mfe2, [dep('x', '1.0.0')]),
  ]);
  const { graph, state } = await page.evaluate(async () => {
    const [info] = Object.values(globalThis.__NF_ORCHESTRATOR__!.storage);
    return { graph: await info!.loadImportGraph!(), state: info!.importGraphState!() };
  });

  expect(state).toEqual({ status: 'done', startedAt: expect.any(Number), graph });
  expect(graph.files['http://mfe1/comp.js']!.imports).toEqual({
    static: ['http://mfe1/x.js'],
    dynamic: [],
  });
  expect(graph.files['http://mfe2/x.js']!.entries![0]!.resolvesTo).toBe('http://mfe1/x.js');
  expect(graph.remotes['b']!.missing).toEqual({ reason: 'no-graph' });
});

// Documented limits: the graph shows what this orchestrator decided, not what else is on the page. These pin how
// far off that is, so a change is noticed.
test.describe('where the page can differ', () => {
  test("a host's own import map", async ({ nf, page }) => {
    await page.addInitScript(() =>
      document.addEventListener('DOMContentLoaded', () => {
        const imports = { x: 'http://mfe2/x.js' };
        const map = { type: 'importmap', textContent: JSON.stringify({ imports }) };
        document.body.append(Object.assign(document.createElement('script'), map));
      })
    );
    const a = withGraph(remote('a', SCOPE.mfe1, [dep('x', '1.0.0')]));
    const b = withGraph(remote('b', SCOPE.mfe2, [dep('x', '1.0.0')]));
    await nf.init([a, b], { graph: true });
    await nf.loadAll();

    expect((await compare(nf, await nf.graph())).wrong).toEqual([
      'http://mfe1/comp.js static 0: browser http://mfe2/x.js, graph http://mfe1/x.js',
      'http://mfe2/comp.js static 0: browser http://mfe2/x.js, graph http://mfe1/x.js',
    ]);
  });
});
