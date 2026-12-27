import fc from 'fast-check';
import type { RemoteSpec } from './generate-portfolio';
import type { RemoteEntry } from 'lib/core/1.domain';
import { checkV5Entry } from 'lib/testing/v5-entry';
import { convertV4RemoteEntry } from 'lib/v4/convert-v4-remote-entry';
import {
  CHUNK_PREFIX,
  extraRemoteArbitrary,
  generatedImports,
  portfolioArbitrary,
  toRemoteEntries,
  toRemoteEntry,
} from './generate-portfolio';
import { eagerChunksOf } from 'lib/testing/chunk-specifiers';

// One pool (`@p0/m0` with its `sub`, `@p0/m1` root only) and the unpooled `extra`.
const remote = (spec: Partial<RemoteSpec> = {}): RemoteSpec => ({
  pools: [{ major: 0, minor: 0, patch: 0, range: 'caret', members: ['root+sub', 'root'] }],
  strictVersion: false,
  extra: 0,
  ...spec,
});

const chunksOf = (entry: RemoteEntry) =>
  entry.shared.map(s => {
    const chunks = eagerChunksOf(entry, s.packageName);
    return chunks.length > 0 ? chunks : undefined;
  });

const shape = (spec: Partial<RemoteSpec>) => {
  const entry = toRemoteEntry(remote(spec), 0);
  const chunks = chunksOf(entry);
  return entry.shared.map((s, i) => [s.packageName, chunks[i], Object.keys(s.entries)]);
};

// As published: the provider adds `url`, the step `remoteEntryUrl`.
const wire = ({ url: _url, remoteEntryUrl: _remoteEntryUrl, ...entry }: RemoteEntry) => entry;

const chunk = (name: string) => [`${name}.js`];

describe('toRemoteEntry with chunks', () => {
  it('leaves an unchunked build without chunks', () => {
    expect(shape({})).toEqual([
      ['@p0/m0', undefined, ['@p0/m0', '@p0/m0/sub']],
      ['@p0/m1', undefined, ['@p0/m1']],
      ['extra', undefined, ['extra']],
    ]);
  });

  // Chunk names follow content (package and tag), so two builds of one tag emit the same chunk specifier.
  it('gives each record a chunk of its own when dense', () => {
    expect(shape({ chunks: 'dense' })).toEqual([
      ['@p0/m0', chunk('chunk-p0_m0-17.0.0'), ['@p0/m0', '@p0/m0/sub']],
      ['@p0/m1', chunk('chunk-p0_m1-17.0.0'), ['@p0/m1']],
      ['extra', chunk('chunk-extra-1.0.0'), ['extra']],
    ]);
  });

  it('names every chunk, lazy ones too, in r0 alone', () => {
    const names = ['chunk-p0_m0-17.0.0', 'chunk-p0_m1-17.0.0', 'chunk-extra-1.0.0'];
    const dense = (index: number) => toRemoteEntry(remote({ chunks: 'dense' }), index);

    expect(dense(0).chunkImports).toEqual(
      Object.fromEntries(
        names.flatMap(name => [
          [`${CHUNK_PREFIX}/${name}`, `${name}.js`],
          [`${CHUNK_PREFIX}/route-${name}`, `${name}.lazy.js`],
        ])
      )
    );
    expect(dense(1).chunkImports).toBeUndefined();
    expect(chunksOf(dense(1))).toEqual(names.map(chunk));
    for (const index of [0, 1]) expect(checkV5Entry(wire(dense(index)))).toEqual([]);
  });

  // The generator's prefix, not core's default: the orchestrator must read chunk names, never assume them.
  it('ships one chunk pseudo-external per record when flat', () => {
    const c = (name: string) => `${CHUNK_PREFIX}/${name}`;
    expect(shape({ chunks: 'flat' })).toEqual([
      ['@p0/m0', undefined, ['@p0/m0', '@p0/m0/sub']],
      ['@p0/m1', undefined, ['@p0/m1']],
      ['extra', undefined, ['extra']],
      [c('chunk-p0_m0-17.0.0'), undefined, [c('chunk-p0_m0-17.0.0')]],
      [c('chunk-p0_m1-17.0.0'), undefined, [c('chunk-p0_m1-17.0.0')]],
      [c('chunk-extra-1.0.0'), undefined, [c('chunk-extra-1.0.0')]],
    ]);
    expect(CHUNK_PREFIX).not.toBe('@nf-internal');
  });

  // Flat chunking is v4 only. Its pseudo-externals are already dense records, so converting changes the version
  // alone and the oracles can keep reading the published entry.
  it('publishes a flat-chunking build as v4, which converts to itself at v5', () => {
    const entry = toRemoteEntry(remote({ chunks: 'flat' }), 0);

    expect(entry.$version).toBe('v4');
    expect(convertV4RemoteEntry(entry)).toEqual({ ...entry, $version: 'v5' });
  });
});

describe('generatedImports', () => {
  it("imports the pool's first member and `extra`, when the build ships them", () => {
    const importsOf = generatedImports([
      toRemoteEntry(remote(), 0),
      toRemoteEntry(remote({ extra: null }), 1),
    ]);

    expect(importsOf('r0', '@p0/m1')).toEqual(['@p0/m0', 'extra']);
    expect(importsOf('r0', '@p0/m0/sub')).toEqual(['extra']);
    expect(importsOf('r0', '@p0/m0')).toEqual(['extra']);
    expect(importsOf('r0', 'extra')).toEqual([]);
    expect(importsOf('r1', '@p0/m1')).toEqual(['@p0/m0']);
  });
});

describe('toRemoteEntry with declared packages', () => {
  const records = (spec: Partial<RemoteSpec>) =>
    toRemoteEntry(remote(spec), 0).shared.map(s => [s.packageName, Object.keys(s.entries)]);

  // `.package()` on every mapping: each entrypoint its own package, a secondary without its root included.
  it('ships each entrypoint as a package of its own', () => {
    expect(
      records({
        dense: true,
        pools: [{ major: 0, minor: 0, patch: 0, range: 'caret', members: ['root+sub', 'sub'] }],
      })
    ).toEqual([
      ['@p0/m0', ['@p0/m0']],
      ['@p0/m0/sub', ['@p0/m0/sub']],
      ['@p0/m1/sub', ['@p0/m1/sub']],
      ['extra', ['extra']],
    ]);
  });

  it('gives a declared secondary a chunk of its own', () => {
    expect(chunksOf(toRemoteEntry(remote({ dense: true, chunks: 'dense' }), 0))).toEqual([
      chunk('chunk-p0_m0-17.0.0'),
      chunk('chunk-p0_m0_sub-17.0.0'),
      chunk('chunk-p0_m1-17.0.0'),
      chunk('chunk-extra-1.0.0'),
    ]);
  });

  // Fixed seed: guards that the opt-in dimension reaches the case the declared-package rule is about, a
  // declared `/sub` package beside another build's copy of the same `/sub` as an entry of its package.
  it('draws declared and undeclared copies of one secondary in one portfolio', () => {
    const portfolios = fc.sample(portfolioArbitrary({ dense: true }), {
      seed: 42,
      numRuns: 100,
    });
    const mixed = portfolios.filter(spec => {
      const infos = toRemoteEntries(spec).flatMap(e => e.shared);
      return infos.some(
        declared =>
          declared.packageName.endsWith('/sub') &&
          infos.some(
            other =>
              other.packageName !== declared.packageName && declared.packageName in other.entries
          )
      );
    });
    expect(mixed.length).toBeGreaterThan(25);
  });
});

describe('toRemoteEntry with siblings', () => {
  // `@p0/m0` (the framework root) and two independent libraries under the npm name `@p0/c`.
  const siblings = (spec: Partial<RemoteSpec>) =>
    toRemoteEntry(
      remote({
        siblings: true,
        pools: [
          { major: 0, minor: 0, patch: 0, range: 'caret', members: ['root', 'root+sub', 'root'] },
        ],
        extra: null,
        ...spec,
      }),
      0
    ).shared.map(s => [s.packageName, Object.keys(s.entries)]);

  // Core's name rule for what no `.package()` declares: one record per npm name.
  it('groups siblings into their npm package in a build that declares nothing', () => {
    expect(siblings({})).toEqual([
      ['@p0/m0', ['@p0/m0']],
      ['@p0/c', ['@p0/c/m1', '@p0/c/m1/sub', '@p0/c/m2']],
    ]);
  });

  it('ships each sibling as a declared package with its secondary entrypoint', () => {
    expect(siblings({ dense: true })).toEqual([
      ['@p0/m0', ['@p0/m0']],
      ['@p0/c/m1', ['@p0/c/m1', '@p0/c/m1/sub']],
      ['@p0/c/m2', ['@p0/c/m2']],
    ]);
  });

  it('names a fresh remote loaded later like the portfolio', () => {
    const [spec] = fc.sample(
      portfolioArbitrary({ siblings: true }).filter(s => !!s.remotes[0]!.siblings),
      {
        seed: 7,
        numRuns: 1,
      }
    );
    const extras = fc.sample(extraRemoteArbitrary(spec!), { seed: 7, numRuns: 20 });
    expect(extras.every(r => r.siblings)).toBe(true);
  });
});
