import type { DenseSharedInfo, RemoteEntry, SharedExternal } from 'lib/core/1.domain';
import { portfolio } from 'lib/testing/pooling/portfolio';
import { onGlobalThis, readStored } from 'lib/testing/stored-state';
import { eagerRows } from 'lib/testing/chunk-specifiers';

/**
 * A cache stamped by another orchestrator version is dropped (the top-level `version`), so a
 * released shape change needs no bump of its own. Within one version it does matter: unbundled builds all
 * stamp 'dev' and keep each other's caches, and the release notes must say when an upgrade changes what is
 * stored. This pins the stored key and fields so such a change is a visible decision: a change that adds, renames or
 * drops one fails here, and the fix is to update the list and say so in the release notes.
 *
 * The keys are read off what a real page commits, so the portfolio below must exercise every optional
 * field: a host with a version, an import graph, integrity and bare chunks, eager chunks on every owner (an exposed module, a shared and a scoped external), a
 * subpool (`servedBy`), an island (`poolCause`) and a stored election (`poolName`, `poolWinner`).
 */
describe('stored shape', () => {
  const NAMESPACE = 'nf-storage-schema-pin';

  const shared = (
    packageName: string,
    version: string,
    requiredVersion: string,
    o: Partial<DenseSharedInfo> = {}
  ): DenseSharedInfo => ({
    packageName,
    version,
    requiredVersion,
    singleton: true,
    strictVersion: true,
    pool: 'fw',
    entries: { [packageName]: `${packageName.slice(1).replace('/', '_')}.js` },
    ...o,
  });

  const entry = (
    name: string,
    extra: Partial<RemoteEntry>,
    ...sharedInfo: DenseSharedInfo[]
  ): RemoteEntry => ({
    $version: 'v5',
    name,
    url: `http://${name}/remoteEntry.json`,
    remoteEntryUrl: `http://${name}/remoteEntry.json`,
    exposes: [],
    shared: sharedInfo,
    ...extra,
  });

  const keysOf = (objects: object[]) => [...new Set(objects.flatMap(o => Object.keys(o)))].sort();

  it('lists every stored key', async () => {
    const p = portfolio({}, { hosts: ['host'], storage: NAMESPACE, realRepositories: true });
    await p.runInit([
      entry(
        'host',
        {
          exposes: [{ key: './App', outFileName: 'app.js' }],
          chunks: {
            ...eagerRows({ '@fw/core': ['chunk-core.js'], tslib: ['chunk-tslib.js'] }),
            exposed: { exposes: { './App': ['chunk-app.js'] } },
          },
          version: '1.0.0',
          importGraph: 'nf-graph.json',
          integrity: { 'fw_core.js': 'sha384-pinned', 'app.js': 'sha384-pinned' },
          chunkImports: {
            '@pin-chunk/app': 'chunk-app.js',
            '@pin-chunk/core': 'chunk-core.js',
            '@pin-chunk/tslib': 'chunk-tslib.js',
          },
        },
        shared('@fw/core', '19.2.0', '^19.2.0', { preload: true }),
        shared('@fw/common', '19.2.0', '^19.2.0'),
        shared('tslib', '2.0.0', '^2.0.0', {
          singleton: false,
          pool: undefined,
          preload: true,
        })
      ),
      // mfe-b and mfe-c pin 19.1.0, so they run mfe-b's build as a subpool; mfe-d's ~18 is an island.
      entry(
        'mfe-b',
        {},
        shared('@fw/core', '19.1.0', '19.1.0'),
        shared('@fw/anim', '19.1.0', '19.1.0')
      ),
      entry(
        'mfe-c',
        {},
        shared('@fw/core', '19.1.0', '19.1.0'),
        shared('@fw/anim', '19.1.0', '19.1.0')
      ),
      entry('mfe-d', {}, shared('@fw/core', '18.0.0', '~18.0.0')),
    ]);
    p.reload();

    // The key names are pinned off the raw namespace, the sections through the reader every spec uses.
    const storage = (globalThis as unknown as Record<string, Record<string, unknown>>)[NAMESPACE]!;
    const stored = readStored(onGlobalThis(NAMESPACE));
    const externals = Object.values(stored.shared!).flatMap(scope =>
      Object.values(scope)
    ) as SharedExternal[];
    const versions = externals.flatMap(e => e.versions);
    const remotes = Object.values(stored.remotes!);
    const scoped = Object.values(stored.scoped!).flatMap(byExternal => Object.values(byExternal));

    expect({
      storage: Object.keys(storage).sort(),
      sharedExternal: keysOf(externals),
      sharedVersion: keysOf(versions),
      sharedVersionMeta: keysOf(versions.flatMap(v => v.remotes)),
      remoteInfo: keysOf(remotes),
      hashRow: keysOf(remotes.flatMap(r => r.integrity ?? [])),
      remoteModule: keysOf(remotes.flatMap(r => r.exposes)),
      scopedVersion: keysOf(scoped),
      cache: keysOf([JSON.parse(storage['cache'] as string)]),
    }).toEqual({
      storage: ['cache'],
      sharedExternal: ['dirty', 'poolName', 'poolWinner', 'servingBuild', 'versions'],
      sharedVersion: ['action', 'host', 'remotes', 'tag'],
      sharedVersionMeta: [
        'cached',
        'eagerChunks',
        'entries',
        'name',
        'pool',
        'poolCause',
        'preload',
        'requiredVersion',
        'servedBy',
        'strictVersion',
      ],
      remoteInfo: [
        'chunkImports',
        'exposes',
        'importGraph',
        'integrity',
        'remoteEntryUrl',
        'scopeUrl',
        'version',
      ],
      hashRow: ['hashes', 'packages'],
      remoteModule: ['eagerChunks', 'file', 'moduleName'],
      scopedVersion: ['eagerChunks', 'entries', 'preload', 'tag'],
      cache: ['remotes', 'scoped', 'shared', 'undecidedScopes', 'version'],
    });
  });
});
