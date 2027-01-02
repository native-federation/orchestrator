import { test, expect } from '../harness/federation';
import type { BootApi } from '../harness/boot';
import { dep, remote, SCOPE } from '../harness/portfolio';

type Page = { __nfe2e: BootApi };

const fw = (major: number) => [dep('@fw/core', `${major}.0.0`), dep('@fw/forms', `${major}.0.0`)];
const strict = { strictExternalCompatibility: true };

for (const shim of [false, true]) {
  const mode = shim ? 'shim mode' : 'native';

  // Each deployment has its own url, and no manifest lists `lazy`, so storage keeps its old build.
  test(`a page starts without the cache after a major upgrade left an old remote in it, ${mode}`, async ({
    nf,
  }) => {
    const lazy = remote('team/lazy', SCOPE.mfe2, fw(17));
    await nf.init([remote('team/shell', SCOPE.mfe1, fw(17))], { shim, strict, unlisted: [lazy] });
    await nf.initRemoteEntry(lazy.url);

    const shell = remote('team/shell', SCOPE.mfe3, fw(18));
    const upgraded = remote('team/lazy', SCOPE.mfe4, fw(18));
    await nf.init([shell], { shim, strict, unlisted: [upgraded] });

    expect(await nf.maps()).toHaveLength(1);
    expect(await nf.warns()).toContain(
      'Init failed on the stored cache, starting again without it. Stored remotes: team/shell, team/lazy.'
    );
    await nf.initRemoteEntry(upgraded.url);
    const seen = { '@fw/core': 'mfe3|@fw/core@18.0.0', '@fw/forms': 'mfe3|@fw/forms@18.0.0' };
    expect((await nf.load(shell.name)).seen).toEqual(seen);
    expect((await nf.load(upgraded.name)).seen).toEqual(seen);

    await nf.init([shell], { shim, strict, unlisted: [upgraded] });
    expect(nf.fetches()).toEqual([]);
    expect((await nf.load(upgraded.name)).seen).toEqual(seen);
  });

  test(`a second init that is refused leaves the page on its first map, ${mode}`, async ({
    nf,
    page,
  }) => {
    const shell = remote('team/shell', SCOPE.mfe1, fw(17));
    const other = remote('team/other', SCOPE.mfe2, fw(18));
    await nf.init([shell], { shim, strict, unlisted: [other] });
    const before = await nf.maps();

    const second = page.evaluate(
      ([manifest, o]) => (globalThis as unknown as Page).__nfe2e.init(manifest, o).then(() => {}),
      [{ [other.name]: other.url }, { shim, strict }] as const
    );

    await expect(second).rejects.toThrow("Could not pool 'fw' in scope __GLOBAL__.");
    expect(await nf.maps()).toEqual(before);
    expect((await nf.load(shell.name)).seen['@fw/core']).toBe('mfe1|@fw/core@17.0.0');
  });
}
