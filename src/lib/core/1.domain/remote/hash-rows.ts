import type { FederationInfo } from '../remote-entry/remote-entry.contract';
import type { HashRow } from './remote-info.contract';

type Hashed = Pick<FederationInfo, 'integrity' | 'chunks' | 'shared' | 'exposes'>;

/** The hashes per build that can go unused, by core's contract; the row without `packages` is always needed. */
export function toHashRows({ integrity = {}, chunks, shared, exposes }: Hashed): HashRow[] {
  const builds = Object.values(chunks ?? {});
  // Without every row (a transform may have set one to null) nothing says what was built together.
  if (!chunks || builds.some(build => !build))
    return [{ hashes: Object.entries(integrity).flat() }];

  const entriesOf = new Map<string, string[]>();
  for (const { packageName, entries } of shared)
    entriesOf.set(packageName, [...(entriesOf.get(packageName) ?? []), ...Object.values(entries)]);

  const always: HashRow = { hashes: [] };
  const rows = [always];
  const rowOf = new Map<string, HashRow>();
  // Two builds can write one file.
  const put = (files: string[], row: HashRow) => {
    for (const file of files) rowOf.set(file, (rowOf.get(file) ?? row) === row ? row : always);
  };
  const putBuild = (packages: string[], other: string[]) => {
    const canGoUnused = packages.length > 0 && packages.every(name => entriesOf.has(name));
    const row = canGoUnused ? { packages, hashes: [] } : always;
    if (canGoUnused) rows.push(row);
    put(other, row);
    for (const name of packages) put(entriesOf.get(name) ?? [], row);
  };

  put(
    exposes.map(({ outFileName }) => outFileName),
    always
  );
  const listed = new Set<string>();
  for (const { packages = [], eager = [], other = [], exposes: modules = {} } of builds) {
    put([...eager, ...Object.values(modules).flat()], always);
    putBuild(packages, other);
    for (const name of packages) listed.add(name);
  }
  for (const name of entriesOf.keys()) if (!listed.has(name)) putBuild([name], []);

  for (const [file, hash] of Object.entries(integrity))
    (rowOf.get(file) ?? always).hashes.push(file, hash);
  return rows.filter(({ hashes }) => hashes.length > 0);
}
