import type { DenseSharedInfo, RemoteEntry } from 'lib/core/1.domain';
import { portfolio, publishesChunks } from './portfolio';
import { CHUNK_PREFIX } from './generate-portfolio';
import { eagerRows } from 'lib/testing/chunk-specifiers';

/**
 * The harness itself: its oracle must be armed in every mode, or a fixture passes while tearing a remote.
 * With `realRepositories` the remotes' scope URLs come from the remote-info repository, not from the
 * constructor's `scopeUrls` (which such fixtures pass as `{}`); reading the latter checked no remote at all.
 */
describe('portfolio harness', () => {
  const shared = (packageName: string, version: string): DenseSharedInfo =>
    ({
      packageName,
      version,
      requiredVersion: version,
      singleton: true,
      strictVersion: false,
      pool: 'fw',
      entries: { [packageName]: `${packageName.slice(1).replace('/', '_')}.js` },
    }) as DenseSharedInfo;

  const entry = (name: string, ...sharedInfo: DenseSharedInfo[]): RemoteEntry =>
    ({
      name,
      url: `http://${name}/remoteEntry.json`,
      exposes: [],
      shared: sharedInfo,
    }) as unknown as RemoteEntry;

  it('fails runInit on a torn record when the repositories are real', async () => {
    const p = portfolio({}, { storage: 'nf-portfolio-harness', realRepositories: true });
    // Exact ranges: b (2.0.0, newest) wins, a is islanded with its whole family in `scope` rows.
    await p.runInit([
      entry('a', shared('@fw/core', '1.0.0'), shared('@fw/router', '1.0.0')),
      entry('b', shared('@fw/core', '2.0.0'), shared('@fw/router', '2.0.0')),
    ]);
    p.reload();

    // Tear a by hand: its router row turns `skip`, so it runs its own core 1.0.0 next to b's router 2.0.0. The
    // record stays clean, so the warm init elects nothing and only generates the map from it.
    const router = p.record('@fw/router');
    router.versions = router.versions.map(v =>
      v.tag === '1.0.0'
        ? { ...v, action: 'skip' as const, remotes: v.remotes.map(({ poolCause: _, ...r }) => r) }
        : v
    );
    p.adapters.sharedExternalsRepo.addOrUpdate('@fw/router', router, undefined);

    await expect(p.runInit()).rejects.toThrow(/__GLOBAL__\|fw/);
  });

  // The no-tear oracle's `isChunked`: an owner's chunks are its own record's, while a chunk pseudo-external is
  // imported by every file of its build.
  it('reads chunked specifiers off the published entry', () => {
    const owned = {
      ...entry(
        'a',
        { ...shared('@fw/core', '1.0.0'), preload: true },
        shared('@fw/router', '1.0.0')
      ),
      chunks: eagerRows({ '@fw/core': ['chunk-C1.js'] }),
    };
    const flat = entry('b', shared('@fw/router', '1.0.0'), {
      ...shared(`${CHUNK_PREFIX}/chunk-x`, '1.0.0'),
      entries: { [`${CHUNK_PREFIX}/chunk-x`]: 'chunk-x.js' },
    });

    expect(publishesChunks(owned, '@fw/core')).toBe(true);
    expect(publishesChunks(owned, '@fw/router')).toBe(false);
    expect(publishesChunks(flat, '@fw/router')).toBe(true);
    expect(publishesChunks(undefined, '@fw/core')).toBe(false);
  });
});
