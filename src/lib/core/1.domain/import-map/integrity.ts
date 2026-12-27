import type { ImportMap } from './import-map.contract';
import type { RemoteInfo } from '../remote/remote-info.contract';
import * as _path from 'lib/utils/path';

// Unmapped files too: a chunk imported relatively or lazily may have no row, and an Integrity-Policy blocks
// a module without a hash. Only builds without a package in `used` are left out.
export function addIntegrity(
  importMap: ImportMap,
  { scopeUrl, integrity = [] }: Pick<RemoteInfo, 'scopeUrl' | 'integrity'>,
  used?: ReadonlySet<string>
): void {
  for (const { packages, hashes } of integrity) {
    if (used && packages && !packages.some(name => used.has(name))) continue;
    for (let i = 0; i < hashes.length; i += 2)
      (importMap.integrity ??= {})[_path.join(scopeUrl, hashes[i]!)] = hashes[i + 1]!;
  }
}
