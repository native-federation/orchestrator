import { addChunks, initialChunkFiles } from './chunks';
import type { ImportMap } from './import-map.contract';
import type { ChunkMap } from '../remote-entry/remote-entry.contract';

const SCOPE = 'http://my.service/mfe1/';

// One initial and one lazy row, under a custom prefix; neither key is what the file name would give.
const CHUNKS: ChunkMap = {
  '@test-chunk/shell': { file: 'chunk-Q7RT.js', initial: true },
  '@test-chunk/route': { file: 'chunk-ZK2M.js' },
};

describe('addChunks', () => {
  it("maps every row under the owner's scope with the owner's hash", () => {
    const importMap: ImportMap = { imports: {} };

    addChunks(
      importMap,
      {
        scopeUrl: SCOPE,
        integrity: { 'chunk-Q7RT.js': 'sha384-Q7', 'chunk-ZK2M.js': 'sha384-ZK' },
      },
      CHUNKS
    );

    expect(importMap).toEqual({
      imports: {},
      scopes: {
        [SCOPE]: {
          '@test-chunk/shell': `${SCOPE}chunk-Q7RT.js`,
          '@test-chunk/route': `${SCOPE}chunk-ZK2M.js`,
        },
      },
      integrity: {
        [`${SCOPE}chunk-Q7RT.js`]: 'sha384-Q7',
        [`${SCOPE}chunk-ZK2M.js`]: 'sha384-ZK',
      },
    });
  });

  // v4 never wrote an empty scope, and an empty one would only add noise to the committed map.
  it.each([
    ['an empty map', {}],
    ['no map', undefined],
  ])('creates no scope for %s', (_name, chunks) => {
    const importMap: ImportMap = { imports: {} };

    addChunks(importMap, { scopeUrl: SCOPE }, chunks);

    expect(importMap).toEqual({ imports: {} });
  });
});

describe('initialChunkFiles', () => {
  it('lists the files of the initial rows only', () => {
    expect(initialChunkFiles(CHUNKS)).toEqual(['chunk-Q7RT.js']);
  });
});
