import { eagerPreloadUrls, type PreloadCandidate } from './eager-preloads';
import type { ImportMap } from './import-map.contract';

describe('eagerPreloadUrls', () => {
  const map = {
    imports: { lib: 'http://r1/lib.js' },
    scopes: { 'http://r2/': { own: 'http://r2/own.js' } },
  };

  const copy = (
    scopeUrl: string,
    entryFiles: string[],
    chunkFiles: string[]
  ): PreloadCandidate => ({
    scopeUrl,
    entryFiles,
    chunkFiles,
  });

  it('includes a served copy with its chunks, from imports and scopes', () => {
    expect(
      eagerPreloadUrls(map, [
        copy('http://r1/', ['lib.js'], ['chunk-L.js']),
        copy('http://r2/', ['own.js'], []),
      ])
    ).toEqual(['http://r1/lib.js', 'http://r1/chunk-L.js', 'http://r2/own.js']);
  });

  // r0's copy lost version resolution; its chunks would never be requested either.
  it('skips a copy the map does not serve, chunks included', () => {
    expect(eagerPreloadUrls(map, [copy('http://r0/', ['lib.js'], ['chunk-L.js'])])).toEqual([]);
  });

  // Pooling or a claim may serve some of a copy's specifiers from another copy. Its chunks are the union over
  // all its entries, so preloading them would fetch code for entries the page never runs from this copy.
  it('skips a copy the map serves only in part, chunks included', () => {
    expect(
      eagerPreloadUrls(map, [copy('http://r1/', ['lib.js', 'lib-sub.js'], ['chunk-L.js'])])
    ).toEqual([]);
  });

  it('lists each URL once', () => {
    const lib = copy('http://r1/', ['lib.js'], ['chunk-L.js']);

    expect(eagerPreloadUrls(map, [lib, lib])).toEqual(['http://r1/lib.js', 'http://r1/chunk-L.js']);
  });

  // `every` holds for no entries at all; such a copy must not bring its chunks on its own.
  it('skips a copy without entries', () => {
    expect(eagerPreloadUrls(map, [copy('http://r1/', [], ['chunk-L.js'])])).toEqual([]);
  });

  // `initialChunkFiles` passes only `initial` rows, so a copy whose chunks are all lazy brings none.
  it('preloads only the entries of a copy with no initial chunk rows', () => {
    expect(eagerPreloadUrls(map, [copy('http://r1/', ['lib.js'], [])])).toEqual([
      'http://r1/lib.js',
    ]);
  });

  // The common case, nobody opted in: the map is never read, so its URL set is never built.
  it('returns nothing without reading the map when there are no candidates', () => {
    const untouchable = {
      get imports(): ImportMap['imports'] {
        throw new Error('read the map');
      },
    } as ImportMap;

    expect(eagerPreloadUrls(untouchable, [])).toEqual([]);
  });
});
