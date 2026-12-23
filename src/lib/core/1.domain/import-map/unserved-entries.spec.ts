import { unservedEntries } from './unserved-entries';

describe('unservedEntries', () => {
  const lib = { entries: { lib: 'lib.js', 'lib/sub': 'lib_sub.js' } };
  const other = { entries: { other: 'other.js' } };
  const unserved = (copies: { entries: Record<string, string> }[], ...served: string[]) =>
    [...unservedEntries(copies, file => served.includes(file))].sort();

  it('names every entry of a copy that serves none', () => {
    expect(unserved([lib, other], 'other.js')).toEqual(['lib.js', 'lib_sub.js']);
  });

  // The served entry may import its sibling by relative path.
  it('names no entry of a copy that serves one of them', () => {
    expect(unserved([lib, other], 'lib_sub.js')).toEqual(['other.js']);
  });

  it('keeps a file that a served copy lists too, in either order', () => {
    // Served through `extra.js`, which only this copy lists, so `lib` itself stays unserved.
    const sub = { entries: { 'lib/sub': 'lib_sub.js', 'lib/sub/extra': 'extra.js' } };

    expect(unserved([sub, lib], 'extra.js')).toEqual(['lib.js']);
    expect(unserved([lib, sub], 'extra.js')).toEqual(['lib.js']);
  });
});
