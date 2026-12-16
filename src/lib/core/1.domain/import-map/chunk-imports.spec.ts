import { addChunkImports } from './chunk-imports';
import type { ImportMap } from './import-map.contract';

const SCOPE = 'http://my.service/mfe1/';

describe('addChunkImports', () => {
  it("adds a row per chunk to the remote's own scope, beside the rows already there", () => {
    const importMap: ImportMap = {
      imports: { dep: 'http://host/dep.js' },
      scopes: { [SCOPE]: { dep: `${SCOPE}dep.js` } },
    };

    // Neither specifier is what the file name would give.
    addChunkImports(importMap, {
      scopeUrl: SCOPE,
      chunkImports: { '@test-chunk/shell': 'chunk-Q7RT.js', '@test-chunk/route': 'chunk-ZK2M.js' },
    });

    expect(importMap).toEqual({
      imports: { dep: 'http://host/dep.js' },
      scopes: {
        [SCOPE]: {
          dep: `${SCOPE}dep.js`,
          '@test-chunk/shell': `${SCOPE}chunk-Q7RT.js`,
          '@test-chunk/route': `${SCOPE}chunk-ZK2M.js`,
        },
      },
    });
  });

  // An empty scope would only add noise to the committed map.
  it.each([undefined, {}])('creates no scope for a remote that lists none (%s)', chunkImports => {
    const importMap: ImportMap = { imports: {} };

    addChunkImports(importMap, { scopeUrl: SCOPE, ...(chunkImports && { chunkImports }) });

    expect(importMap).toEqual({ imports: {} });
  });
});
