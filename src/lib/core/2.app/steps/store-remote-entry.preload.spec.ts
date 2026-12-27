import type { RemoteEntry, DenseSharedInfo } from 'lib/core/1.domain';
import { eagerRows } from 'lib/testing/chunk-specifiers';
import { portfolio } from 'lib/testing/pooling/portfolio';

/**
 * A warm page never refetches a remoteEntry, so what preloading reads (the eager chunks, a copy's opt-in) must
 * survive storage.
 */
describe('store-remote-entry: preload fields', () => {
  let storage = 0;

  const shared = (opts: Partial<DenseSharedInfo> = {}): DenseSharedInfo => ({
    packageName: 'lib',
    version: '1.0.0',
    requiredVersion: '^1.0.0',
    singleton: true,
    strictVersion: false,
    entries: { lib: 'lib.js' },
    ...opts,
  });

  const X_CHUNKS = ['chunk-W.js', 'chunk-X.js'];

  const entry = (
    name: string,
    lib: Partial<DenseSharedInfo>,
    rows: RemoteEntry['chunks'] = {}
  ): RemoteEntry => ({
    $version: 'v5',
    name,
    url: `http://${name}/remoteEntry.json`,
    remoteEntryUrl: `http://${name}/remoteEntry.json`,
    exposes: [
      { key: './x', outFileName: 'x.js' },
      { key: './z', outFileName: 'z.js' },
      { key: './y', outFileName: 'y.js' },
    ],
    shared: [shared(lib)],
    chunks: { ...rows, exposed: { exposes: { './x': X_CHUNKS, './z': ['chunk-Z.js'] } } },
  });

  const fresh = () =>
    portfolio({}, { storage: `nf-store-preload-${storage++}`, realRepositories: true });

  // [remote, preload] for every stored copy of `lib`.
  const copies = (p: ReturnType<typeof fresh>) =>
    p.stored()['lib']!.versions.flatMap(v => v.remotes.map(r => [r.name, r.preload]));

  it('keeps the opt-in on the copy an init stores, across a reload', async () => {
    const p = fresh();
    await p.runInit([entry('a', { preload: true }), entry('b', { version: '1.1.0' })]);
    p.reload();

    expect(copies(p)).toEqual([
      ['b', undefined],
      ['a', true],
    ]);
  });

  it('keeps the opt-in on the copy a runtime load stores', async () => {
    const p = fresh();
    await p.runInit([entry('a', {})]);
    await p.runDynamic(entry('b', { preload: true }));
    p.reload();

    expect(copies(p)).toEqual([
      ['a', undefined],
      ['b', true],
    ]);
  });

  it("keeps a module's eager chunks and stores none for a module without", async () => {
    const p = fresh();
    await p.runInit([entry('a', {})]);
    p.reload();

    expect(p.adapters.remoteInfoRepo.tryGet('a').get()!.exposes).toEqual([
      { moduleName: './x', file: 'x.js', eagerChunks: X_CHUNKS },
      { moduleName: './z', file: 'z.js', eagerChunks: ['chunk-Z.js'] },
      { moduleName: './y', file: 'y.js' },
    ]);
  });

  const storedChunks = async (lib: Partial<DenseSharedInfo>, rows: RemoteEntry['chunks']) => {
    const p = fresh();
    await p.runInit([entry('a', lib, rows)]);
    p.reload();
    return lib.singleton === false
      ? p.adapters.scopedExternalsRepo.tryGet('a').get()!['lib']!.eagerChunks
      : p.stored()['lib']!.versions[0]!.remotes[0]!.eagerChunks;
  };

  it.each([true, false])(
    "keeps a marked copy's eager chunks across a reload (singleton: %s)",
    async singleton => {
      const rows = eagerRows({ lib: X_CHUNKS, other: ['chunk-O.js'] });

      expect(await storedChunks({ singleton, preload: true }, rows)).toEqual(X_CHUNKS);
    }
  );

  // The row's list is for the bundle's packages with `preload`; `lib` only shares the bundle with one.
  it('stores no eager chunks on a copy without the opt-in', async () => {
    const rows = { ui: { packages: ['lib', 'marked'], eager: X_CHUNKS } };

    expect(await storedChunks({}, rows)).toBeUndefined();
  });

  it('stores no eager chunks for a marked copy whose row lists none, or that no row names', async () => {
    const rows = { ui: { packages: ['lib'], other: ['chunk-L.js'] } };

    expect(await storedChunks({ preload: true }, rows)).toBeUndefined();
    expect(await storedChunks({ preload: true }, {})).toBeUndefined();
  });

  // A 4.x build could split a package over two bundles; its converted entry names it in both rows.
  it('collects the eager chunks of every row that names the package', async () => {
    const rows = {
      'b-core': { packages: ['lib'], eager: ['chunk-C.js'] },
      'b-http': { packages: ['lib', 'other'], eager: ['chunk-H.js'] },
    };

    expect(await storedChunks({ preload: true }, rows)).toEqual(['chunk-C.js', 'chunk-H.js']);
  });

  it('stores an entry without chunks', async () => {
    const p = fresh();
    const { chunks: _chunks, ...bare } = entry('a', { preload: true });
    await p.runInit([bare]);
    p.reload();

    expect(p.adapters.remoteInfoRepo.tryGet('a').get()!.exposes[0]).toEqual({
      moduleName: './x',
      file: 'x.js',
    });
  });

  it('keeps the opt-in on a scoped copy', async () => {
    const p = fresh();
    await p.runInit([entry('a', { singleton: false, preload: true })]);
    p.reload();

    expect(p.adapters.scopedExternalsRepo.tryGet('a').get()!['lib']).toMatchObject({
      preload: true,
    });
  });
});
