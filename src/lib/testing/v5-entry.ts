import type {
  ChunkMap,
  DenseSharedInfo,
  ExposesInfo,
  FederationInfo,
} from '@softarc/native-federation/domain';

/**
 * Every way `entry` is not a remoteEntry core 5 could have written; empty when it is one. JSON imports hide
 * wire drift from `tsc`, so the key lists below are what notice a changed core wire: each must name exactly
 * the keys of core's type, or this file stops compiling.
 */
export function checkV5Entry(entry: object): string[] {
  const problems: string[] = [];
  const raw = entry as Record<string, unknown>;
  const unknownKeys = (where: string, value: object, known: Record<string, true>) => {
    for (const key of Object.keys(value))
      if (!(key in known)) problems.push(`${where}: unknown key '${key}'`);
  };
  const chunkMap = (where: string, chunks: unknown) => {
    if (chunks === undefined) return;
    const rows = Object.entries(chunks as ChunkMap);
    if (rows.length === 0) problems.push(`${where}: empty chunks`);
    for (const [key, row] of rows) {
      unknownKeys(`${where}.chunks['${key}']`, row, CHUNK_KEYS);
      if ('initial' in row && row.initial !== true)
        problems.push(`${where}.chunks['${key}']: initial is ${String(row.initial)}`);
    }
  };

  if (raw.$version !== 'v5') problems.push(`$version is ${String(raw.$version)}`);
  unknownKeys('entry', raw, ENTRY_KEYS);

  const packages = new Set<string>();
  ((raw.shared ?? []) as Record<string, unknown>[]).forEach((record, i) => {
    const where = `shared[${i}] ${String(record.packageName)}`;
    unknownKeys(where, record, SHARED_KEYS);
    if (!record.entries) problems.push(`${where}: no entries`);
    chunkMap(where, record.chunks);
    const pkg = `${String(record.packageName)}|${String(record.shareScope)}`;
    if (packages.has(pkg)) problems.push(`${where}: a second record of the package`);
    packages.add(pkg);
  });

  ((raw.exposes ?? []) as Record<string, unknown>[]).forEach((exposed, i) => {
    const where = `exposes[${i}] ${String(exposed.key)}`;
    unknownKeys(where, exposed, EXPOSES_KEYS);
    chunkMap(where, exposed.chunks);
  });

  return problems;
}

const ENTRY_KEYS = {
  $version: true,
  name: true,
  exposes: true,
  shared: true,
  integrity: true,
  buildNotificationsEndpoint: true,
} satisfies Record<keyof FederationInfo, true>;

const SHARED_KEYS = {
  singleton: true,
  strictVersion: true,
  requiredVersion: true,
  version: true,
  packageName: true,
  shareScope: true,
  pool: true,
  preload: true,
  dev: true,
  entries: true,
  chunks: true,
} satisfies Record<keyof DenseSharedInfo, true>;

const EXPOSES_KEYS = {
  key: true,
  outFileName: true,
  chunks: true,
  element: true,
  dev: true,
} satisfies Record<keyof ExposesInfo, true>;

const CHUNK_KEYS = { file: true, initial: true } satisfies Record<keyof ChunkMap[string], true>;
