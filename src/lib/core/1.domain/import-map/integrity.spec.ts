import { addIntegrity } from './integrity';
import type { ImportMap } from './import-map.contract';

describe('addIntegrity', () => {
  const remote = {
    scopeUrl: 'http://b/',
    integrity: [
      { hashes: ['x.js', 'sha384-BX', 'chunk-unlisted.js', 'sha384-BC'] },
      { packages: ['ui', 'rx'], hashes: ['ui.js', 'sha384-UI'] },
    ],
  };

  it('adds every hash beside the ones of other remotes', () => {
    const importMap: ImportMap = { imports: {}, integrity: { 'http://a/x.js': 'sha384-X' } };

    addIntegrity(importMap, remote);

    expect(importMap.integrity).toEqual({
      'http://a/x.js': 'sha384-X',
      'http://b/x.js': 'sha384-BX',
      'http://b/chunk-unlisted.js': 'sha384-BC',
      'http://b/ui.js': 'sha384-UI',
    });
  });

  it.each([
    ['leaves out a row none of whose packages is used', ['other'], false],
    ['keeps a row when one of its packages is used', ['rx'], true],
  ])('%s', (_name, used, kept) => {
    const importMap: ImportMap = { imports: {} };

    addIntegrity(importMap, remote, new Set(used));

    expect('http://b/ui.js' in importMap.integrity!).toBe(kept);
    expect(importMap.integrity).toHaveProperty(['http://b/x.js'], 'sha384-BX');
  });

  it.each([undefined, []])('adds no block for a remote that hashed nothing (%s)', integrity => {
    const importMap: ImportMap = { imports: {} };

    addIntegrity(importMap, { scopeUrl: 'http://b/', ...(integrity && { integrity }) });

    expect(importMap).toEqual({ imports: {} });
  });
});
