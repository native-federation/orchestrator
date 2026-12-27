import type { ConvertLegacyRemoteEntry } from 'lib/core/2.app/config/mode.contract';
import type { FederationInfo } from 'lib/core/1.domain/remote-entry/remote-entry.contract';

type SharedInfo = FederationInfo['shared'][number];
type ExposesInfo = FederationInfo['exposes'][number];
type Chunks = NonNullable<FederationInfo['chunks']>;

// Core 4.10's chunks, per exposed module.
type V4ChunkMap = Record<string, { file: string; initial?: true }>;

type V4Shared = Omit<SharedInfo, 'entries'> & {
  entries?: Record<string, string>;
  outFileName?: string;
  bundle?: string;
};
type V4Dense = V4Shared & { entries: Record<string, string> };
type V4Exposes = ExposesInfo & { chunks?: V4ChunkMap };

type V4RemoteEntry = Omit<
  FederationInfo,
  '$version' | 'shared' | 'exposes' | 'chunkImports' | 'chunks'
> & {
  $version?: string;
  shared?: V4Shared[];
  exposes?: V4Exposes[];
  chunks?: Record<string, string[]>;
};

// upstream: core 4.12.0 dist/lib/domain/core/chunk.js:1-9 (toChunkImport)
const CHUNK_PREFIX = '@nf-internal';
const SCRIPT_EXTENSION = /\.(m|c)?js$/;
function toChunkImport(fileName: string): string {
  if (fileName.startsWith('./')) {
    fileName = fileName.slice(2);
  }
  const packageName = fileName.replace(SCRIPT_EXTENSION, '');
  return CHUNK_PREFIX + '/' + packageName;
}

// upstream: core 4.12.0 dist/lib/utils/normalize.js:19-25 (inferPackageFromSecondary)
function inferPackageFromSecondary(secondary: string): string {
  const parts = secondary.split('/');
  if (secondary.startsWith('@') && parts.length >= 2) {
    return parts[0] + '/' + parts[1];
  }
  return parts[0]!;
}

// upstream: core 4.12.0 dist/lib/core/output/densify-externals.js:3-41 (densifyExternals), called by the
// 4.x orchestrator with no declared packages
function groupFlat(shared: V4Shared[]): V4Dense[] {
  const result: V4Dense[] = [];
  const groupIndex = new Map<string, number>();
  for (const entry of shared) {
    if ('entries' in entry) {
      result.push(entry as V4Dense);
      continue;
    }
    if (entry.packageName.startsWith(CHUNK_PREFIX)) {
      const { outFileName, ...rest } = entry;
      result.push({ ...rest, entries: { [entry.packageName]: outFileName! } });
      continue;
    }
    const { outFileName, packageName, dev, ...meta } = entry;
    const parent = inferPackageFromSecondary(packageName);
    const sig = JSON.stringify(meta, Object.keys(meta).sort());
    const key = parent + ' ' + sig;
    const existing = groupIndex.get(key);
    if (existing === undefined) {
      const dense: V4Dense = {
        ...meta,
        packageName: parent,
        entries: { [packageName]: outFileName! },
      };
      if (dev !== undefined) dense.dev = dev;
      groupIndex.set(key, result.length);
      result.push(dense);
    } else {
      result[existing]!.entries[packageName] = outFileName!;
    }
  }
  return result;
}

// The first map listed wins a key both have.
const union = <T>(...maps: (Record<string, T> | undefined)[]): Record<string, T> => {
  const out: Record<string, T> = {};
  for (const map of maps)
    for (const [key, value] of Object.entries(map ?? {})) if (!(key in out)) out[key] = value;
  return out;
};

const sortedSet = (values: string[]): string[] => [...new Set(values)].sort();

// Never in `shared`, so by core's contract its row counts as in use: core 4 doesn't say what the packages
// without a bundle were built with, and up to 4.6 mappings were built with the exposed modules.
const UNKNOWN = '(unknown)';

// Without `integrity`, only the rows with something to preload.
function toChunks(
  shared: V4Dense[],
  exposes: V4Exposes[],
  bundles: Record<string, string[]>,
  integrity: V4RemoteEntry['integrity']
): Chunks {
  const byBundle = new Map<string, V4Dense[]>();
  for (const record of shared) {
    const bundle = record.bundle ?? UNKNOWN;
    const records = byBundle.get(bundle);
    if (records) records.push(record);
    else byBundle.set(bundle, [record]);
  }
  const listed = new Map<string, number>();
  for (const files of [
    ...Object.values(bundles),
    ...exposes.map(({ chunks = {} }) => Object.values(chunks).map(({ file }) => file)),
  ])
    for (const file of new Set(files)) listed.set(file, (listed.get(file) ?? 0) + 1);

  const rows: Chunks = {};
  for (const [bundle, records] of byBundle) {
    const files = sortedSet(bundles[bundle] ?? []);
    // A 4.10 host preloads a `preload` record's whole bundle.
    const eager = records.some(r => r.preload) ? files : [];
    if (!integrity && eager.length === 0) continue;
    const other = files.filter(f => !eager.length && integrity?.[f] && listed.get(f) === 1);
    const packages = records.map(r => r.packageName);
    rows[bundle] = {
      packages: sortedSet(bundle === UNKNOWN ? [UNKNOWN, ...packages] : packages),
      ...(eager.length > 0 ? { eager } : {}),
      ...(other.length > 0 ? { other } : {}),
    };
  }

  const eagerByModule = exposes.flatMap(({ key, chunks = {} }) => {
    const eager = Object.values(chunks).flatMap(({ file, initial }) => (initial ? [file] : []));
    return eager.length > 0 ? [[key, sortedSet(eager)] as const] : [];
  });
  if (eagerByModule.length > 0) rows['exposed'] = { exposes: Object.fromEntries(eagerByModule) };
  return rows;
}

// One record per package, aligned to the record holding the package root as core 5 aligns at build time.
function alignPackages(shared: V4Dense[]): SharedInfo[] {
  const byPackage = new Map<string, V4Dense[]>();
  for (const record of shared) {
    const records = byPackage.get(record.packageName);
    if (records) records.push(record);
    else byPackage.set(record.packageName, [record]);
  }
  return [...byPackage.values()].map(records => {
    const main = records.find(r => r.packageName in r.entries) ?? records[0]!;
    const ordered = [main, ...records.filter(r => r !== main)];
    const { bundle: _bundle, ...record } = main;
    return { ...record, entries: union(...ordered.map(r => r.entries)) };
  });
}

/** Converts a remoteEntry built with Native Federation 4 into a v5 entry; pass it as `convertLegacyRemoteEntryFn`. */
export const convertV4RemoteEntry: ConvertLegacyRemoteEntry = legacy => {
  const {
    $version: _version,
    chunks: bundles = {},
    shared = [],
    exposes = [],
    ...rest
  } = legacy as V4RemoteEntry;

  const records = groupFlat(shared);
  const chunks = toChunks(records, exposes, bundles, rest.integrity);

  // A 4.x build imports every chunk by a bare name, so each one it lists needs a row.
  const chunkImports = union(
    ...exposes.map(({ chunks = {} }) =>
      Object.fromEntries(Object.entries(chunks).map(([specifier, { file }]) => [specifier, file]))
    ),
    ...Object.values(bundles).map(files =>
      Object.fromEntries(files.map(file => [toChunkImport(file), file]))
    )
  );
  return {
    ...rest,
    $version: 'v5',
    exposes: exposes.map(({ chunks: _chunks, ...module }) => module),
    shared: alignPackages(records),
    ...(Object.keys(chunks).length > 0 ? { chunks } : {}),
    ...(Object.keys(chunkImports).length > 0 ? { chunkImports } : {}),
  };
};
