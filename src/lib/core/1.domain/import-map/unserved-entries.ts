import type { SharedVersionMeta } from '../externals/version.contract';

// Decided per copy: a build may let one entry of a package import another by relative path, so a copy served in
// part keeps the rows of all its entries.
export function unservedEntries(
  copies: Iterable<Pick<SharedVersionMeta, 'entries'>>,
  isServed: (file: string) => boolean
): Set<string> {
  const unserved = new Set<string>();
  const kept = new Set<string>();
  for (const { entries } of copies) {
    const files = Object.values(entries);
    const into = files.some(isServed) ? kept : unserved;
    for (const file of files) into.add(file);
  }
  // One file can be an entry of two copies.
  for (const file of kept) unserved.delete(file);
  return unserved;
}
