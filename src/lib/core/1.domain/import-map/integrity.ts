import type { ImportMap } from './import-map.contract';
import type { RemoteInfo } from '../remote/remote-info.contract';
import * as _path from 'lib/utils/path';

// Every file the remote hashed, except the entries of shared copies the map doesn't serve: those are only imported by
// name. A chunk may be imported relatively or lazily and listed nowhere but `integrity`, and an Integrity-Policy
// blocks a module without a hash.
export function addIntegrity(
  importMap: ImportMap,
  { scopeUrl, integrity }: Pick<RemoteInfo, 'scopeUrl' | 'integrity'>,
  unserved: ReadonlySet<string>
): void {
  // Normalised once: this loop runs for every hashed file on the page.
  const base = _path.join(scopeUrl, '');
  for (const file in integrity) {
    if (unserved.has(file)) continue;
    const url = file.startsWith('/') ? _path.join(scopeUrl, file) : base + file;
    (importMap.integrity ??= {})[url] = integrity[file]!;
  }
}
