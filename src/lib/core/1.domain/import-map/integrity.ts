import type { ImportMap } from './import-map.contract';
import type { RemoteInfo } from '../remote/remote-info.contract';
import * as _path from 'lib/utils/path';

// Every file the remote hashed, not only the mapped ones: a chunk imported relatively or lazily may have
// no row, and an Integrity-Policy blocks a module without a hash.
export function addIntegrity(
  importMap: ImportMap,
  { scopeUrl, integrity = {} }: Pick<RemoteInfo, 'scopeUrl' | 'integrity'>
): void {
  for (const [file, hash] of Object.entries(integrity))
    (importMap.integrity ??= {})[_path.join(scopeUrl, file)] = hash;
}
