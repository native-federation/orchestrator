import type { DenseSharedInfo, RemoteEntry } from 'lib/core/1.domain';

type Chunks = NonNullable<RemoteEntry['chunks']>;

/** A row per package, as if each was built alone. Core lists `eager` only for a package with `preload`. */
export const eagerRows = (eager: Record<string, string[]>): Chunks =>
  Object.fromEntries(
    Object.entries(eager).flatMap(([name, files]) =>
      files.length > 0 ? [[`browser-${name}`, { packages: [name], eager: files }]] : []
    )
  );

/** `eagerRows` for the records with `preload`. */
export const preloadRows = (
  shared: DenseSharedInfo[],
  chunksOf: (info: DenseSharedInfo) => string[]
): Chunks =>
  eagerRows(
    Object.fromEntries(shared.filter(s => s.preload).map(s => [s.packageName, chunksOf(s)]))
  );

/** The eager chunks of the builds `packageName` is in. */
export const eagerChunksOf = (entry: Pick<RemoteEntry, 'chunks'>, packageName: string): string[] =>
  Object.values(entry.chunks ?? {}).flatMap(row =>
    row.packages?.includes(packageName) ? (row.eager ?? []) : []
  );

/** The specifier a build's files import one of its chunks by: its bare name, else the file beside them. */
export const chunkSpecifierOf = (entry: Pick<RemoteEntry, 'chunkImports'>) => {
  const bare = new Map(
    Object.entries(entry.chunkImports ?? {}).map(([name, file]) => [file, name])
  );
  return (file: string): string => bare.get(file) ?? `./${file}`;
};

/**
 * The same build importing its chunks by bare names, `<prefix>/<file stem>`: every eager chunk its rows list,
 * and `unlisted`, the ones no row does.
 */
export const withBareChunks = (
  entry: RemoteEntry,
  prefix: string,
  unlisted: string[] = []
): RemoteEntry => ({
  ...entry,
  chunkImports: Object.fromEntries(
    [
      ...Object.values(entry.chunks ?? {}).flatMap(row => [
        ...(row.eager ?? []),
        ...Object.values(row.exposes ?? {}).flat(),
      ]),
      ...unlisted,
    ].map(file => [`${prefix}/${file.replace(/\.js$/, '')}`, file])
  ),
});
