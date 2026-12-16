import { addIntegrity } from './integrity';
import type { ImportMap } from './import-map.contract';

describe('addIntegrity', () => {
  it('adds a row per hashed file beside the rows of other remotes', () => {
    const importMap: ImportMap = { imports: {}, integrity: { 'http://a/x.js': 'sha384-X' } };

    addIntegrity(importMap, {
      scopeUrl: 'http://b/',
      integrity: { 'x.js': 'sha384-BX', 'chunk-unlisted.js': 'sha384-BC' },
    });

    expect(importMap.integrity).toEqual({
      'http://a/x.js': 'sha384-X',
      'http://b/x.js': 'sha384-BX',
      'http://b/chunk-unlisted.js': 'sha384-BC',
    });
  });

  it.each([undefined, {}])('adds no block for a remote that hashed nothing (%s)', integrity => {
    const importMap: ImportMap = { imports: {} };

    addIntegrity(importMap, { scopeUrl: 'http://b/', ...(integrity && { integrity }) });

    expect(importMap).toEqual({ imports: {} });
  });
});
