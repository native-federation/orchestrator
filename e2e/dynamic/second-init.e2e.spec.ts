import { test, expect } from '../harness/federation';
import type { BootApi } from '../harness/boot';
import { dep, remote, SCOPE } from '../harness/portfolio';

// Outside `pooling/`: its no-tear check reads one record per page, and these pages have two.
// Not with `mapOverrides`: there the last map wins, so x moves to a later build.
for (const [mode, shim] of [
  ['native', false],
  ['shim mode', true],
] as const)
  for (const [what, declared] of [
    ['serves another build', dep('x', '1.1.0')],
    ['does not know the package', dep('y', '1.0.0')],
  ] as const)
    // A later map can't repoint x, so a row for x in c's scope would run a second copy.
    test(`a remote loaded after a second init that ${what} runs the copy the page has, ${mode}`, async ({
      nf,
      page,
    }) => {
      const first = remote('team/a', SCOPE.mfe1, [dep('x', '1.0.0')]);
      const second = remote('team/b', SCOPE.mfe2, [declared]);
      const c = remote('team/c', SCOPE.mfe3, [dep('x', '1.0.0')]);
      await nf.init([first], {
        ...(shim ? { shim, mapOverrides: false } : {}),
        unlisted: [second, c],
      });
      await nf.load(first.name);
      await page.evaluate(
        ([url, shim]) =>
          (globalThis as unknown as { __nfe2e: BootApi }).__nfe2e
            .init({ 'team/b': url }, { shim, namespace: 'second' })
            .then(() => {}),
        [second.url, shim] as const
      );
      await nf.initRemoteEntry(c.url);

      expect((await nf.load(c.name)).seen).toEqual({ x: 'mfe1|x@1.0.0' });
      expect(await nf.buildsOf('x')).toHaveLength(1);
    });
