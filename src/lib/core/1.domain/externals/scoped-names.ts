import type { RemoteName } from '../remote/remote-info.contract';
import { GLOBAL_SCOPE, type ScopedExternals, type SharedExternals } from './external.contract';
import type { Specifier } from './specifier';

// The names some remote's scope maps, so a file may have resolved them without `imports`. `without` is a loaded
// remote the record already holds, but whose files have not run.
export function namesMappedInScopes(
  scoped: ScopedExternals,
  shared: SharedExternals,
  without: RemoteName
): Set<Specifier> {
  const names = new Set<Specifier>();
  const add = (remote: RemoteName, entries: Record<Specifier, string>) => {
    if (remote !== without) Object.keys(entries).forEach(name => names.add(name));
  };

  for (const [remote, externals] of Object.entries(scoped))
    for (const { entries } of Object.values(externals)) add(remote, entries);

  for (const [scope, externals] of Object.entries(shared))
    for (const { versions } of Object.values(externals))
      for (const { action, remotes } of versions)
        for (const copy of remotes)
          if (scope !== GLOBAL_SCOPE || action === 'scope' || copy.servedBy)
            add(copy.name, copy.entries);

  return names;
}
