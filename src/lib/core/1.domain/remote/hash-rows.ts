import type { FederationInfo } from '../remote-entry/remote-entry.contract';
import type { HashRow } from './remote-info.contract';

type Hashed = Pick<FederationInfo, 'integrity' | 'chunks' | 'shared' | 'exposes'>;

// A row per build that can go unused; the row without `packages` holds the hashes that are always needed.
export function toHashRows({ integrity = {}, chunks, shared, exposes }: Hashed): HashRow[] {
  const builds = Object.values(chunks ?? {});
  // Without every row and its packages (a transform may null them) nothing says what was built together.
  if (!chunks || builds.some(build => !build || build.packages === null))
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

  put(
    exposes.map(({ outFileName }) => outFileName),
    always
  );
  const listed = new Set(builds.flatMap(({ packages }) => packages ?? []));
  const lone: typeof builds = [...entriesOf.keys()]
    .filter(name => !listed.has(name))
    .map(name => ({ packages: [name] }));
  for (const build of [...builds, ...lone]) {
    const packages = build.packages ?? [];
    const canGoUnused = packages.length > 0 && packages.every(name => entriesOf.has(name));
    const row = canGoUnused ? { packages, hashes: [] } : always;
    if (canGoUnused) rows.push(row);
    put([...(build.eager ?? []), ...Object.values(build.exposes ?? {}).flat()], always);
    put([...(build.other ?? []), ...packages.flatMap(name => entriesOf.get(name) ?? [])], row);
  }

  for (const [file, hash] of Object.entries(integrity))
    (rowOf.get(file) ?? always).hashes.push(file, hash);
  return rows.filter(({ hashes }) => hashes.length > 0);
}
