import type { Page } from '@playwright/test';
import { test, expect, type Federation } from '../harness/federation';
import { chunkImport, dep, recorded, remote, EXPOSED } from '../harness/portfolio';
import type { RemoteEntry } from 'lib/core/1.domain';

/**
 * A fleet mixing remotes built with Native Federation 4 and 5, booted with `convertLegacyRemoteEntryFn`:
 * the converter's e2e coverage. The three recorded entries are served in the core 4.x shape they were
 * recorded in (see fixtures/README.md), so `convertV4RemoteEntry` runs in the page; the harness generates
 * their files from what the same converter makes of them. Only `v410`'s `integrity` values are replaced, by
 * the hashes of the generated files (see `withServedIntegrity` in harness/server.ts).
 *
 * - `mfe1`: flat externals and flat chunking, no `$version`
 * - `mfe2`: flat externals, dense chunking, `$version: 'v4'`
 * - `v410`: core 4.10's shape: exposed chunks with lazy rows, a `preload` record, integrity
 * - `v5`: a harness-emitted v5 entry with an initial and a lazy chunk (the lazy route)
 */

const V5 = 'http://v5/';

const v5Remote = (): RemoteEntry => {
  const entry = remote('team/v5', V5, [
    dep('@angular/core', '22.0.8', { req: '~22.0.3', chunks: ['core-chunk.js'] }),
    dep('rxjs', '7.8.2'),
  ]);
  const chunks = {
    [chunkImport('comp-a.js')]: { file: 'comp-a.js', initial: true as const },
    [chunkImport('route.js')]: { file: 'route.js' },
  };
  return { ...entry, exposes: entry.exposes.map(exposed => ({ ...exposed, chunks })) };
};

const fleet = () => [recorded('mfe1'), recorded('mfe2'), recorded('v410'), v5Remote()];

const exposedOf = (remotes: RemoteEntry[]) =>
  remotes.flatMap(entry => entry.exposes.map(exposed => [entry.name, exposed.key] as const));

const repeated = (urls: string[]) => urls.filter((url, i) => urls.indexOf(url) !== i);

// Console errors and uncaught exceptions: the orchestrator logs a resolution failure, the browser throws one.
const watchErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', error => errors.push(error.message));
  return errors;
};

// The remote entries as the page received them. Served converted, the recorded entries would boot just as well
// and the converter would never run in the page: this keeps the spec from passing vacuously.
const watchEntries = (page: Page, remotes: RemoteEntry[]) => {
  const urls = new Set(remotes.map(r => r.url));
  const bodies = new Map<string, Promise<{ $version?: string }>>();
  page.on('response', response => {
    if (urls.has(response.url())) bodies.set(response.url(), response.json());
  });
  return async () =>
    Object.fromEntries(
      await Promise.all(remotes.map(async r => [r.name, (await bodies.get(r.url))?.$version]))
    );
};

const SERVED_VERSIONS = {
  'team/mfe1': undefined,
  'team/mfe2': 'v4',
  'team/v410': 'v4',
  'team/v5': 'v5',
};

const expectEachFetchedOnce = (nf: Federation) => {
  expect(nf.chunkLoads().length).toBeGreaterThan(0);
  expect(repeated(nf.chunkLoads())).toEqual([]);
};

for (const shim of [false, true]) {
  test.describe(`a v4 and v5 fleet (${shim ? 'es-module-shims, shim mode' : 'native import maps'})`, () => {
    test('loads every exposed module and the lazy route, each chunk fetched once', async ({
      nf,
      page,
    }) => {
      const errors = watchErrors(page);
      const remotes = fleet();
      const servedVersions = watchEntries(page, remotes);
      await nf.init(remotes, { shim, v4: true, pooling: false });
      expect(await servedVersions()).toEqual(SERVED_VERSIONS);

      expect(nf.fetches().sort()).toEqual(remotes.map(r => r.url).sort());
      await nf.preload('team/v410', './comp-a');
      for (const [name, key] of exposedOf(remotes))
        expect((await nf.load(name, key)).remote).toBe(name);
      expect(await nf.lazy('team/v5', EXPOSED)).toEqual(['v5|route.js']);

      expect(await nf.errors()).toEqual([]);
      expect(errors).toEqual([]);
      expectEachFetchedOnce(nf);
      // v410's `preload` record and the preloaded module: each link is the one request for its file.
      const links = (await nf.links()).map(l => l.href);
      expect(links.length).toBeGreaterThan(0);
      for (const href of links) expect(nf.requests().filter(url => url === href)).toEqual([href]);
    });
  });
}

// The control: without the converter the recorded entries are skipped, which pins that the harness serves them
// in their 4.x shape. If it ever served the converted document instead, the tests above would stay green while
// the converter no longer ran in the page.
test('skips the recorded remotes without the converter and still loads the v5 one', async ({
  nf,
}) => {
  const remotes = fleet();
  await nf.init(remotes, { pooling: false });

  const warns = await nf.warns();
  for (const [name, key] of exposedOf(remotes.slice(0, 3))) {
    expect(warns.filter(warn => warn.includes(name))).not.toEqual([]);
    await expect(nf.load(name, key)).rejects.toThrow();
  }
  expect((await nf.load('team/v5', EXPOSED)).remote).toBe('team/v5');
});

test('boots the fleet through quickstart-v4.mjs', async ({ nf, page }) => {
  const errors = watchErrors(page);
  const remotes = fleet();
  const servedVersions = watchEntries(page, remotes);
  await nf.quickstartV4(remotes);
  expect(await servedVersions()).toEqual(SERVED_VERSIONS);

  for (const [name, key] of exposedOf(remotes)) {
    const loaded = await page.evaluate(
      ([n, k]) =>
        (
          window as unknown as {
            loadRemoteModule: (n: string, k: string) => Promise<{ remote: string }>;
          }
        )
          .loadRemoteModule(n, k)
          .then(module => module.remote),
      [name, key] as const
    );
    expect(loaded).toBe(name);
  }

  expect(errors).toEqual([]);
  expectEachFetchedOnce(nf);
});
