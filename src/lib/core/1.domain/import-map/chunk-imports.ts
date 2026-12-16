import type { ImportMap } from './import-map.contract';
import type { RemoteInfo } from '../remote/remote-info.contract';
import * as _path from 'lib/utils/path';

// Specifiers are read verbatim: a build picks its own names. A remote without any imports its chunks relatively.
export function addChunkImports(
  importMap: ImportMap,
  { scopeUrl, chunkImports = {} }: Pick<RemoteInfo, 'scopeUrl' | 'chunkImports'>
): void {
  for (const [specifier, file] of Object.entries(chunkImports)) {
    importMap.scopes ??= {};
    (importMap.scopes[scopeUrl] ??= {})[specifier] = _path.join(scopeUrl, file);
  }
}
