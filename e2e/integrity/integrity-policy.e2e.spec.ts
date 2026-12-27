import { test, expect } from '../harness/federation';
import {
  dep,
  remote,
  withBareChunks,
  withExposedChunks,
  EXPOSED,
  SCOPE,
} from '../harness/portfolio';
import type { RemoteEntry } from 'lib/core/1.domain';

/**
 * A page that enforces an `Integrity-Policy`: the browser blocks every module script without a hash in the
 * import map. So a module that runs here had a hash, and the right one. Native only, since es-module-shims
 * does not read the header.
 */

const FILES = ['comp.js', 'comp-a.js', 'comp-lazy.js', 'ui.js', 'ui-a.js', 'rx.js', 'rx-a.js'];

// The server replaces each hash by the served file's.
const hashed = (entry: RemoteEntry, files = FILES): RemoteEntry => ({
  ...entry,
  integrity: Object.fromEntries(files.map(file => [file, ''])),
});

const app = (name: string, scopeUrl: string, version: string) =>
  withExposedChunks(
    remote(name, scopeUrl, [
      dep('ui', version, { chunks: ['ui-a.js'] }),
      dep('rx', version, { chunks: ['rx-a.js'] }),
    ]),
    ['comp-a.js'],
    ['comp-lazy.js']
  );

test.describe('an enforced Integrity-Policy (native)', () => {
  for (const bare of [false, true])
    test(`runs every module, with ${bare ? 'bare' : 'relative'} chunk imports`, async ({ nf }) => {
      // mfe2's packages serve mfe1 too; mfe3's are incompatible and serve itself.
      const [mfe1, mfe2, mfe3] = [
        app('team/mfe1', SCOPE.mfe1, '1.0.0'),
        app('team/mfe2', SCOPE.mfe2, '1.1.0'),
        app('team/mfe3', SCOPE.mfe3, '2.0.0'),
      ].map(entry => hashed(bare ? withBareChunks(entry) : entry)) as [
        RemoteEntry,
        RemoteEntry,
        RemoteEntry,
      ];

      for (const start of ['cold', 'warm'])
        await test.step(start, async () => {
          await nf.init([mfe1, mfe2], { policy: true, unlisted: [mfe3] });
          await nf.loadAll();
          expect(await nf.lazy('team/mfe1', EXPOSED)).toEqual(['mfe1|comp-lazy.js']);
          expect(await nf.lazy('team/mfe2', EXPOSED)).toEqual(['mfe2|comp-lazy.js']);
        });

      await test.step('runtime load', async () => {
        await nf.initRemoteEntry(mfe3.url);
        expect((await nf.load('team/mfe3')).seen).toEqual({
          ui: 'mfe3|ui@2.0.0',
          rx: 'mfe3|rx@2.0.0',
        });
        expect(await nf.lazy('team/mfe3', EXPOSED)).toEqual(['mfe3|comp-lazy.js']);
      });
    });

  // ui and rx share a bundle, zone has its own.
  test('runs every module without the hashes of an unused build', async ({ nf }) => {
    const build = (name: string, scopeUrl: string, ui: string, rx: string, zone: string) => {
      const entry = withExposedChunks(
        remote(name, scopeUrl, [
          dep('ui', ui, { chunks: ['ui-a.js'] }),
          dep('rx', rx, { chunks: ['ui-a.js'] }),
          dep('zone', zone, { chunks: ['zone-a.js'] }),
        ]),
        ['comp-a.js'],
        ['comp-lazy.js']
      );
      return hashed(
        {
          ...entry,
          chunks: {
            ...entry.chunks,
            ui: { packages: ['ui', 'rx'], other: ['ui-a.js'] },
            zone: { packages: ['zone'], other: ['zone-a.js'] },
          },
        },
        [
          'comp.js',
          'comp-a.js',
          'comp-lazy.js',
          'ui.js',
          'rx.js',
          'ui-a.js',
          'zone.js',
          'zone-a.js',
        ]
      );
    };
    const mfe1 = build('team/mfe1', SCOPE.mfe1, '1.1.0', '1.0.0', '1.0.0');
    const mfe2 = build('team/mfe2', SCOPE.mfe2, '1.0.0', '1.1.0', '1.1.0');
    const mfe3 = build('team/mfe3', SCOPE.mfe3, '1.0.0', '1.0.0', '2.0.0');
    const hashedFiles = async (scopeUrl: string) =>
      Object.keys((await nf.map()).integrity!)
        .filter(url => url.startsWith(scopeUrl))
        .map(url => url.slice(scopeUrl.length));

    for (const start of ['cold', 'warm'])
      await test.step(start, async () => {
        await nf.init([mfe1, mfe2], { policy: true, unlisted: [mfe3], pooling: false });

        // mfe2's zone serves both, so mfe1 keeps all but its own; each still serves one of ui and rx.
        const all = Object.keys(mfe1.integrity!).sort();
        expect((await hashedFiles(SCOPE.mfe1)).sort()).toEqual(
          all.filter(file => !file.startsWith('zone'))
        );
        expect((await hashedFiles(SCOPE.mfe2)).sort()).toEqual(all);

        await nf.loadAll();
        expect(await nf.lazy('team/mfe1', EXPOSED)).toEqual(['mfe1|comp-lazy.js']);
      });

    await test.step('runtime load', async () => {
      await nf.initRemoteEntry(mfe3.url);
      await nf.load('team/mfe3');
      expect(await nf.lazy('team/mfe3', EXPOSED)).toEqual(['mfe3|comp-lazy.js']);
    });
  });

  // Without these, the tests above would also pass on a page that enforces nothing.
  for (const missing of ['comp.js', 'comp-a.js', 'comp-lazy.js', 'ui-a.js'])
    test(`blocks ${missing} when its hash is missing`, async ({ nf }) => {
      const entry = hashed(
        app('team/mfe1', SCOPE.mfe1, '1.0.0'),
        FILES.filter(file => file !== missing)
      );
      const run = async (policy: boolean) => {
        await nf.init([entry], { policy });
        await nf.load('team/mfe1');
        return nf.lazy('team/mfe1', EXPOSED);
      };

      expect(await run(false)).toEqual(['mfe1|comp-lazy.js']);
      await expect(run(true)).rejects.toThrow('Failed to fetch dynamically imported module');
    });
});
