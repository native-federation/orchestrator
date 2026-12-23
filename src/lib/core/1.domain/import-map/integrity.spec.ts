import { addIntegrity } from './integrity';
import type { ImportMap } from './import-map.contract';

const none = new Set<string>();

describe('addIntegrity', () => {
  it('adds a row per hashed file beside the rows of other remotes', () => {
    const importMap: ImportMap = { imports: {}, integrity: { 'http://a/x.js': 'sha384-X' } };

    addIntegrity(
      importMap,
      {
        scopeUrl: 'http://b/',
        integrity: { 'x.js': 'sha384-BX', 'chunk-unlisted.js': 'sha384-BC' },
      },
      none
    );

    expect(importMap.integrity).toEqual({
      'http://a/x.js': 'sha384-X',
      'http://b/x.js': 'sha384-BX',
      'http://b/chunk-unlisted.js': 'sha384-BC',
    });
  });

  it('drops an unserved shared entry and keeps every other file', () => {
    const importMap: ImportMap = { imports: {} };

    addIntegrity(
      importMap,
      {
        scopeUrl: 'http://b/',
        integrity: { 'dep-a.js': 'sha384-A', 'dep-b.js': 'sha384-B', 'chunk-1.js': 'sha384-C' },
      },
      new Set(['dep-a.js'])
    );

    // dep-b.js is served; chunk-1.js is not mapped, but a chunk can be imported relatively: both keep rows.
    expect(importMap.integrity).toEqual({
      'http://b/dep-b.js': 'sha384-B',
      'http://b/chunk-1.js': 'sha384-C',
    });
  });

  it.each([undefined, {}])('adds no block for a remote that hashed nothing (%s)', integrity => {
    const importMap: ImportMap = { imports: {} };

    addIntegrity(importMap, { scopeUrl: 'http://b/', ...(integrity && { integrity }) }, none);

    expect(importMap).toEqual({ imports: {} });
  });
});
