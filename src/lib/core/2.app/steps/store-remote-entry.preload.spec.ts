import type { RemoteEntry, DenseSharedInfo } from 'lib/core/1.domain';
import { portfolio } from 'lib/testing/pooling/portfolio';

/**
 * A warm page never refetches a remoteEntry, so what preloading reads (a module's chunks, a copy's opt-in) must
 * survive storage. Each owner keeps its chunk map as received: the map needs the lazy rows too.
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

  // A custom prefix: chunk keys are the build's own.
  const X_CHUNKS = {
    '@x-chunk/chunk-LAZY': { file: 'chunk-LAZY.js' },
    '@x-chunk/chunk-X': { file: 'chunk-X.js', initial: true as const },
  };
  const Z_CHUNKS = { '@x-chunk/chunk-Z': { file: 'chunk-Z.js' } };

  const entry = (name: string, lib: Partial<DenseSharedInfo>): RemoteEntry => ({
    $version: 'v5',
    name,
    url: `http://${name}/remoteEntry.json`,
    exposes: [
      {
        key: './x',
        outFileName: 'x.js',
        chunks: X_CHUNKS,
      },
      { key: './z', outFileName: 'z.js', chunks: Z_CHUNKS },
      { key: './y', outFileName: 'y.js' },
    ],
    shared: [shared(lib)],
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

  it("keeps a module's chunk map as received and stores none for a module without", async () => {
    const p = fresh();
    await p.runInit([entry('a', {})]);
    p.reload();

    expect(p.adapters.remoteInfoRepo.tryGet('a').get()!.exposes).toEqual([
      { moduleName: './x', file: 'x.js', chunks: X_CHUNKS },
      { moduleName: './z', file: 'z.js', chunks: Z_CHUNKS },
      { moduleName: './y', file: 'y.js' },
    ]);
  });

  it("keeps a copy's chunk map as received, across a reload", async () => {
    const p = fresh();
    await p.runInit([entry('a', { chunks: X_CHUNKS })]);
    p.reload();

    expect(p.stored()['lib']!.versions[0]!.remotes[0]!.chunks).toEqual(X_CHUNKS);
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
