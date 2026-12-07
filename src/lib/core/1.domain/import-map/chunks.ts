import type { ImportMap } from './import-map.contract';
import type { ChunkMap } from '../remote-entry/remote-entry.contract';
import type { RemoteInfo } from '../remote/remote-info.contract';
import * as _path from 'lib/utils/path';

// Chunk keys are read verbatim: the import prefix is per build, so it is never derived from the file.
export function addChunks(
  importMap: ImportMap,
  owner: Pick<RemoteInfo, 'scopeUrl' | 'integrity'>,
  chunks: ChunkMap | undefined
): void {
  for (const [name, { file }] of Object.entries(chunks ?? {})) {
    const url = _path.join(owner.scopeUrl, file);
    importMap.scopes ??= {};
    (importMap.scopes[owner.scopeUrl] ??= {})[name] = url;
    const hash = owner.integrity?.[file];
    if (hash) (importMap.integrity ??= {})[url] = hash;
  }
}

// Only the static closure is certain to be needed; lazy rows are left to the module's own import().
export function initialChunkFiles(chunks: ChunkMap | undefined): string[] {
  return Object.values(chunks ?? {})
    .filter(chunk => chunk.initial)
    .map(chunk => chunk.file);
}
