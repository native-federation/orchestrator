import { addIntegrity } from './integrity';
import type { ImportMap } from './import-map.contract';

const none = () => false;

describe('addIntegrity', () => {
  it('adds a row per hashed file beside the rows of other remotes', () => {
    const importMap: ImportMap = { imports: {}, integrity: { 'http://a/x.js': 'sha384-X' } };
    const integrity = { 'x.js': 'sha384-BX', 'chunk-unlisted.js': 'sha384-BC' };

    addIntegrity(importMap, { scopeUrl: 'http://b/', integrity }, [], none);

    expect(importMap.integrity).toEqual({
      'http://a/x.js': 'sha384-X',
      'http://b/x.js': 'sha384-BX',
      'http://b/chunk-unlisted.js': 'sha384-BC',
    });
  });

  it.each([undefined, {}])('adds no block for a remote that hashed nothing (%s)', integrity => {
    const importMap: ImportMap = { imports: {} };

    addIntegrity(importMap, { scopeUrl: 'http://b/', ...(integrity && { integrity }) }, [], none);

    expect(importMap).toEqual({ imports: {} });
  });

  it.each(['http://b', 'http://b/'])('joins the file to the scope %s with one slash', scopeUrl => {
    const importMap: ImportMap = { imports: {} };

    addIntegrity(importMap, { scopeUrl, integrity: { 'x.js': 'X', '/y.js': 'Y' } }, [], none);

    expect(importMap.integrity).toEqual({ 'http://b/x.js': 'X', 'http://b/y.js': 'Y' });
  });

  describe('entries of shared copies', () => {
    const lib = { entries: { lib: 'lib.js', 'lib/sub': 'lib_sub.js' } };
    const other = { entries: { other: 'other.js' } };
    const integrity = Object.fromEntries(
      ['lib.js', 'lib_sub.js', 'other.js', 'extra.js', 'chunk.js'].map(file => [file, 'sha384-X'])
    );
    const dropped = (copies: { entries: Record<string, string> }[], served: string) => {
      const importMap: ImportMap = { imports: {} };
      addIntegrity(importMap, { scopeUrl: 'http://b/', integrity }, copies, f => f === served);
      return Object.keys(integrity).filter(file => !(`http://b/${file}` in importMap.integrity!));
    };

    it('drops every entry of a copy that serves none, and only those', () => {
      expect(dropped([lib, other], 'other.js')).toEqual(['lib.js', 'lib_sub.js']);
    });

    // The served entry may import its sibling by relative path.
    it('drops no entry of a copy that serves one of them', () => {
      expect(dropped([lib, other], 'lib_sub.js')).toEqual(['other.js']);
    });

    it('keeps a file that a served copy lists too, in either order', () => {
      // Served through `extra.js`, which only this copy lists, so `lib` itself stays unserved.
      const sub = { entries: { 'lib/sub': 'lib_sub.js', 'lib/sub/extra': 'extra.js' } };

      expect(dropped([sub, lib], 'extra.js')).toEqual(['lib.js']);
      expect(dropped([lib, sub], 'extra.js')).toEqual(['lib.js']);
    });
  });
});
