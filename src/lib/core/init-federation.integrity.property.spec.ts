import fc from 'fast-check';
import type { RemoteEntry } from 'lib/core/1.domain';
import { hashed, rowsFor } from 'lib/testing/integrity-page';
import {
  extraRemotesArbitrary,
  portfolioArbitrary,
  toRemoteEntry,
} from 'lib/testing/pooling/generate-portfolio';
import { emittedUrls } from 'lib/testing/pooling/no-tear';
import { initOrRefuse, lenient, run, TIMEOUT } from 'lib/testing/pooling/property-harness';

// Init, one or two runtime loads and a warm reload over generated portfolios. See `property-harness.ts`.
describe('integrity rows (property)', { timeout: TIMEOUT }, () => {
  it.each([
    [700, {}],
    [701, { mixedScope: 'team' }],
    [702, { shareScope: 'strict' }],
  ])(
    'every map hashes each file but the entries of copies it serves none of (%s, %o)',
    async (offset, scopes) => {
      let overrides = 0;
      await run(
        offset,
        portfolioArbitrary({ maxRemotes: 8, chunks: true, dense: true, ...scopes }).chain(spec =>
          fc.tuple(fc.constant(lenient(spec)), extraRemotesArbitrary(spec))
        ),
        60,
        async ([spec, extras]) => {
          const page = await initOrRefuse(spec, hashed);
          if (!page.ok) return;
          const { importMap } = page.result;
          const loaded: RemoteEntry[] = [...page.entries];
          expect(importMap.integrity ?? {}).toEqual(rowsFor(importMap, loaded));

          for (const extra of extras) {
            const added = hashed(toRemoteEntry(extra, loaded.length, 0, spec.shareScope));
            loaded.push(added);
            const { committed, delta } = await page.rig.load(added);
            expect(delta.integrity ?? {}).toEqual(rowsFor(delta, [added]));
            // An override gets no row, so it may only name a file an earlier map served.
            const own = new URL('./', added.url).href;
            const borrowed = [...emittedUrls(delta)].filter(url => !url.startsWith(own));
            overrides += borrowed.length;
            expect(borrowed.filter(url => !emittedUrls(committed).has(url))).toEqual([]);
          }

          const { importMap: warm } = await page.rig.init(loaded);
          expect(warm.integrity ?? {}).toEqual(rowsFor(warm, loaded));
        }
      );
      if ('mixedScope' in scopes) expect(overrides).toBeGreaterThan(0);
    }
  );
});
