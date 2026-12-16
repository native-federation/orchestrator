import type { RemoteEntry } from 'lib/core/1.domain';

/** The specifier a build's files import one of its chunks by: its bare name, else the file beside them. */
export const chunkSpecifierOf = (entry: Pick<RemoteEntry, 'chunkImports'>) => {
  const bare = new Map(
    Object.entries(entry.chunkImports ?? {}).map(([name, file]) => [file, name])
  );
  return (file: string): string => bare.get(file) ?? `./${file}`;
};

/**
 * The same build importing its chunks by bare names, `<prefix>/<file stem>`: every eager chunk its owners list,
 * and `lazy`, the ones no owner does.
 */
export const withBareChunks = (
  entry: RemoteEntry,
  prefix: string,
  lazy: string[] = []
): RemoteEntry => ({
  ...entry,
  chunkImports: Object.fromEntries(
    [...[...entry.exposes, ...entry.shared].flatMap(owner => owner.eagerChunks ?? []), ...lazy].map(
      file => [`${prefix}/${file.replace(/\.js$/, '')}`, file]
    )
  ),
});
