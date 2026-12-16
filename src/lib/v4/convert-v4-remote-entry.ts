import type { ConvertLegacyRemoteEntry } from 'lib/core/2.app/config/mode.contract';
import type { FederationInfo } from 'lib/core/1.domain/remote-entry/remote-entry.contract';

type SharedInfo = FederationInfo['shared'][number];
type ExposesInfo = FederationInfo['exposes'][number];

// Core 4.10's chunks, per exposed module and shared record.
type V4ChunkMap = Record<string, { file: string; initial?: true }>;

type V4Shared = Omit<SharedInfo, 'entries' | 'eagerChunks'> & {
  chunks?: V4ChunkMap;
  entries?: Record<string, string>;
  outFileName?: string;
  bundle?: string;
};
type V4Dense = V4Shared & { entries: Record<string, string> };
type V4Exposes = Omit<ExposesInfo, 'eagerChunks'> & { chunks?: V4ChunkMap };

type V4RemoteEntry = Omit<FederationInfo, '$version' | 'shared' | 'exposes' | 'chunkImports'> & {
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

const toChunkMap = (files: string[] = [], initial = false): V4ChunkMap =>
  Object.fromEntries(
    files.map(file => [toChunkImport(file), initial ? { file, initial: true as const } : { file }])
  );

// The first map listed wins a key both have.
const union = <T>(...maps: (Record<string, T> | undefined)[]): Record<string, T> => {
  const out: Record<string, T> = {};
  for (const map of maps)
    for (const [key, value] of Object.entries(map ?? {})) if (!(key in out)) out[key] = value;
  return out;
};

const withEagerChunks = <T extends { chunks?: V4ChunkMap }>({ chunks = {}, ...owner }: T) => {
  const eager = Object.values(chunks).flatMap(({ file, initial }) => (initial ? [file] : []));
  return eager.length > 0 ? { ...owner, eagerChunks: [...new Set(eager)].sort() } : owner;
};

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
    return withEagerChunks({
      ...main,
      entries: union(...ordered.map(r => r.entries)),
      chunks: union(...ordered.map(r => r.chunks)),
    });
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

  const records = groupFlat(shared).map(({ bundle, ...record }) => ({
    ...record,
    // A 4.10 host preloads a `preload` record's whole bundle.
    chunks: union(
      record.chunks,
      bundle ? toChunkMap(bundles[bundle], !!record.preload) : undefined
    ),
  }));

  // A 4.x build imports every chunk by a bare name, so each one it lists needs a row.
  const chunkImports = Object.fromEntries(
    Object.entries(
      union(
        ...[...exposes, ...shared].map(owner => owner.chunks),
        ...Object.values(bundles).map(files => toChunkMap(files))
      )
    ).map(([specifier, { file }]) => [specifier, file])
  );
  return {
    ...rest,
    $version: 'v5',
    exposes: exposes.map(withEagerChunks),
    shared: alignPackages(records),
    ...(Object.keys(chunkImports).length > 0 ? { chunkImports } : {}),
  };
};
