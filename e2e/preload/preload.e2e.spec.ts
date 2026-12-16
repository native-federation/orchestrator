import { test, expect, type Federation } from '../harness/federation';
import {
  dep,
  remote,
  withBareChunks,
  withExposedChunks,
  SCOPE,
  EXPOSED,
} from '../harness/portfolio';
import type { DenseSharedInfo } from 'lib/core/1.domain';

/**
 * Preloading in a real browser: what the library hands `preloadInDOM`, checked against what the browser then
 * requests. A preload pays off only when its URL is byte-identical to the one the import map resolves, so
 * every assertion below is about requests: each preloaded file is downloaded once, never twice, and a file
 * of a copy the map does not serve is never downloaded at all.
 */

// A shared copy that opted into preloading; it brings its own eager chunks.
const preloaded = (shared: DenseSharedInfo): DenseSharedInfo =>
  Object.assign(shared, { preload: true as const });

const count = (nf: Federation, url: string) => nf.requests().filter(u => u === url).length;

for (const shim of [false, true]) {
  const rel = shim ? 'modulepreload-shim' : 'modulepreload';

  test.describe(`preloading (${shim ? 'es-module-shims, shim mode' : 'native import maps'})`, () => {
    test("loadRemoteModule preloads the module's chunks, each downloaded once", async ({ nf }) => {
      const chunks = ['comp-a.js', 'comp-b.js'];
      await nf.init(
        [withExposedChunks(remote('team/mfe1', SCOPE.mfe1, [dep('rxjs', '7.8.0')]), chunks)],
        {
          shim,
        }
      );

      await nf.load('team/mfe1', EXPOSED);

      const links = await nf.links();
      expect(links.map(l => l.href)).toEqual(chunks.map(c => `${SCOPE.mfe1}${c}`));
      for (const link of links) {
        expect(link).toMatchObject({ rel, head: true, afterMap: true });
        expect(count(nf, link.href)).toBe(1);
      }
    });

    test("never preloads or downloads the module's lazy chunks", async ({ nf }) => {
      await nf.init(
        [
          withExposedChunks(
            remote('team/mfe1', SCOPE.mfe1, [dep('rxjs', '7.8.0')]),
            ['comp-a.js'],
            ['comp-lazy.js']
          ),
        ],
        { shim }
      );

      await nf.preload('team/mfe1', EXPOSED);
      await nf.load('team/mfe1', EXPOSED);

      expect((await nf.links()).map(l => l.href)).toEqual([
        `${SCOPE.mfe1}comp.js`,
        `${SCOPE.mfe1}comp-a.js`,
      ]);
      expect(count(nf, `${SCOPE.mfe1}comp-a.js`)).toBe(1);
      expect(count(nf, `${SCOPE.mfe1}comp-lazy.js`)).toBe(0);
    });

    // On hover the import has not started yet, so the module itself is preloaded too.
    test('preloadRemoteModule preloads the module and its chunks ahead of the load', async ({
      nf,
    }) => {
      const chunks = ['comp-a.js'];
      await nf.init(
        [withExposedChunks(remote('team/mfe1', SCOPE.mfe1, [dep('rxjs', '7.8.0')]), chunks)],
        {
          shim,
        }
      );

      await nf.preload('team/mfe1', EXPOSED);
      const urls = [`${SCOPE.mfe1}comp.js`, `${SCOPE.mfe1}comp-a.js`];
      expect((await nf.links()).map(l => l.href)).toEqual(urls);

      await nf.load('team/mfe1', EXPOSED);
      for (const url of urls) expect(count(nf, url)).toBe(1);
    });

    test('preloadRemoteModule does nothing for a module it cannot find', async ({ nf }) => {
      await nf.init([remote('team/mfe1', SCOPE.mfe1, [dep('rxjs', '7.8.0')])], { shim });

      await nf.preload('team/mfe1', './missing');
      await nf.preload('team/unknown', EXPOSED);

      expect(await nf.links()).toEqual([]);
    });

    // mfe2 ships the newer copy, so its files serve both remotes and mfe1's never reach the map.
    test('preloads the served copy that opted in, after its map', async ({ nf }) => {
      const lib = preloaded(dep('lib', '1.1.0', { chunks: ['lib-chunk.js'] }));
      await nf.init(
        [
          remote('team/mfe1', SCOPE.mfe1, [dep('lib', '1.0.0', { req: '^1.0.0' })]),
          remote('team/mfe2', SCOPE.mfe2, [lib]),
        ],
        { shim }
      );

      const served = [`${SCOPE.mfe2}lib.js`, `${SCOPE.mfe2}lib-chunk.js`];
      await expect.poll(async () => (await nf.links()).map(l => l.href)).toEqual(served);
      for (const link of await nf.links())
        expect(link).toMatchObject({ rel, head: true, afterMap: true });

      await nf.load('team/mfe1', EXPOSED);
      for (const url of served) expect(count(nf, url)).toBe(1);
      expect(count(nf, `${SCOPE.mfe1}lib.js`)).toBe(0);
    });

    test('ignores the flag on a copy that lost version resolution', async ({ nf }) => {
      const lost = preloaded(dep('lib', '1.0.0', { req: '^1.0.0', chunks: ['lib-chunk.js'] }));
      await nf.init(
        [
          remote('team/mfe1', SCOPE.mfe1, [lost]),
          remote('team/mfe2', SCOPE.mfe2, [dep('lib', '1.1.0')]),
        ],
        { shim }
      );

      await nf.load('team/mfe1', EXPOSED);

      expect(await nf.links()).toEqual([]);
      expect(count(nf, `${SCOPE.mfe1}lib.js`)).toBe(0);
      expect(count(nf, `${SCOPE.mfe1}lib-chunk.js`)).toBe(0);
    });
  });
}

const HASHED = ['comp.js', 'comp-a.js', 'comp-lazy.js', 'rxjs.js'];

// Native only: no difference between the modes is known for an import().
test.describe('lazy chunks (native)', () => {
  for (const bare of [false, true])
    test(`a module imports its lazy ${bare ? 'bare' : 'relative'} chunk, hashed in the map`, async ({
      nf,
    }) => {
      const entry = withExposedChunks(
        remote('team/mfe1', SCOPE.mfe1, [dep('rxjs', '7.8.0')]),
        ['comp-a.js'],
        ['comp-lazy.js']
      );
      // The server replaces each hash by the served file's, so a wrong URL or file would be refused.
      const integrity = Object.fromEntries(HASHED.map(file => [file, '']));
      await nf.init([{ ...(bare ? withBareChunks(entry) : entry), integrity }]);

      await nf.load('team/mfe1', EXPOSED);
      expect(count(nf, `${SCOPE.mfe1}comp-lazy.js`)).toBe(0);

      expect(await nf.lazy('team/mfe1', EXPOSED)).toEqual(['mfe1|comp-lazy.js']);
      expect(count(nf, `${SCOPE.mfe1}comp-lazy.js`)).toBe(1);

      const map = await nf.map();
      expect(Object.keys(map.integrity ?? {}).sort()).toEqual(
        HASHED.map(file => `${SCOPE.mfe1}${file}`).sort()
      );
      // Only a bare chunk has a row.
      expect(map.scopes?.[SCOPE.mfe1]).toEqual(
        bare
          ? {
              '@e2e-chunk/comp-a': `${SCOPE.mfe1}comp-a.js`,
              '@e2e-chunk/comp-lazy': `${SCOPE.mfe1}comp-lazy.js`,
            }
          : undefined
      );
    });
});

/**
 * Chromium fixes a file's import resolutions when it preloads the file, so a later map can no longer change
 * them (it can for a file nothing has fetched yet). An eager preload is still safe on the dynamic path,
 * because a later map only adds: scopes under the new remote's own URL, and global names nobody served yet.
 * The preloaded copy's own imports were all mapped by the map it was preloaded under.
 */
test.describe('preloading and a later import map (native)', () => {
  test('keeps an eagerly preloaded copy on the build the committed map gave it', async ({ nf }) => {
    const lib = preloaded(dep('lib', '1.0.0', { peers: ['rxjs'] }));
    const late = remote('team/mfe3', SCOPE.mfe3, [
      dep('rxjs', '6.0.0', { req: '^6.0.0' }),
      dep('forms', '1.0.0'),
    ]);
    await nf.init([remote('team/mfe1', SCOPE.mfe1, [lib, dep('rxjs', '7.8.0')])], {
      unlisted: [late],
    });
    await expect
      .poll(async () => (await nf.links()).map(l => l.href))
      .toEqual([`${SCOPE.mfe1}lib.js`]);

    await nf.initRemoteEntry(late.url);

    expect((await nf.load('team/mfe1', EXPOSED)).seen['lib']).toBe('mfe1|lib@1.0.0');
    expect(await nf.bindings()).toEqual({ 'mfe1|lib@1.0.0': { rxjs: 'mfe1|rxjs@7.8.0' } });
    expect((await nf.load('team/mfe3', EXPOSED)).seen).toEqual({
      rxjs: 'mfe3|rxjs@6.0.0',
      forms: 'mfe3|forms@1.0.0',
    });
    expect(count(nf, `${SCOPE.mfe1}lib.js`)).toBe(1);
  });
});
