import type { ImportMap } from './import-map.contract';
import type { RemoteInfo } from '../remote/remote-info.contract';
import type { SharedVersionMeta } from '../externals/version.contract';
import * as _path from 'lib/utils/path';

// Every file the remote hashed, except the entries of shared copies the map doesn't serve: builds import those by name,
// so the page runs the serving remote's file. A chunk may be imported relatively or lazily and listed nowhere but `integrity`, and an Integrity-Policy
// blocks a module without a hash.
export function addIntegrity(
  importMap: ImportMap,
  { scopeUrl, integrity }: Pick<RemoteInfo, 'scopeUrl' | 'integrity'>,
  copies: readonly Pick<SharedVersionMeta, 'entries'>[],
  isServed: (file: string) => boolean
): void {
  if (!integrity) return;
  const entryFiles = copies.map(copy => Object.values(copy.entries));
  // Per copy: a served entry may import another one by relative path.
  const kept = new Set(entryFiles.filter(files => files.some(isServed)).flat());
  const dropped = new Set(entryFiles.flat().filter(file => !kept.has(file)));
  // Normalised once: this loop runs for every hashed file on the page.
  const base = _path.join(scopeUrl, '');
  for (const file in integrity) {
    if (dropped.has(file)) continue;
    const url = file.startsWith('/') ? _path.join(scopeUrl, file) : base + file;
    (importMap.integrity ??= {})[url] = integrity[file]!;
  }
}
