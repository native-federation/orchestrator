import {
  type SharedExternal,
  GLOBAL_SCOPE,
  STRICT_SCOPE,
} from 'lib/core/1.domain/externals/external.contract';
import type { ForSharedExternalsStorage } from 'lib/core/2.app/driving-ports/for-shared-externals-storage.port';
import { Optional } from 'lib/utils/optional';
import type { CacheState } from './cache.store';

const createSharedExternalsRepository = (state: CacheState): ForSharedExternalsStorage => ({
  getFromScope: function (shareScope?: string) {
    return { ...state.doc.shared[shareScope ?? GLOBAL_SCOPE] };
  },
  addOrUpdate: function (externalName: string, external: SharedExternal, shareScope?: string) {
    const scopeName = shareScope ?? GLOBAL_SCOPE;
    if (!state.doc.shared[scopeName]) state.doc.shared[scopeName] = {};
    state.doc.shared[scopeName]![externalName] = external;
    state.uncommittedScopes.add(scopeName);
    return this;
  },
  getScopes: function (o = { includeGlobal: true }) {
    if (o.includeGlobal) return Object.keys(state.doc.shared);
    return Object.keys(state.doc.shared).filter(s => s !== GLOBAL_SCOPE);
  },
  // Batched: one traversal of the graph per init instead of one per overridden remote.
  removeFromAllScopes: function (remoteNames: ReadonlySet<string>) {
    if (remoteNames.size === 0) return;

    Object.entries(state.doc.shared).forEach(([scopeName, scope]) => {
      const removeExternals: string[] = [];

      Object.entries(scope).forEach(([name, external]) => {
        let removedCopy = false;

        for (let i = external.versions.length - 1; i >= 0; i--) {
          const version = external.versions[i]!;
          const remotes = version.remotes;
          // The host is `remotes[0]` of a flagged version, and the filter below is about to move it.
          const host = version.host ? remotes[0]?.name : undefined;

          let keep = 0;
          for (let r = 0; r < remotes.length; r++) {
            if (remoteNames.has(remotes[r]!.name)) continue;
            remotes[keep++] = remotes[r]!;
          }
          if (keep !== remotes.length) {
            remotes.length = keep;
            removedCopy = true;
            state.uncommittedScopes.add(scopeName);
            // Or `determine` keeps granting host precedence to a tag the host has left.
            if (host !== undefined && remoteNames.has(host)) version.host = false;
          }

          if (remotes.length === 0) {
            external.versions.splice(i, 1);
            state.uncommittedScopes.add(scopeName);
          }
        }

        // Any lost copy re-elects the external, not only one that emptied a version: the copy may have
        // been the version's basis, or the build a surviving copy's `servedBy` names. A replacement entry
        // that no longer declares this external never marks it dirty itself, so the record would keep
        // pointing at a build that does not serve it any more.
        if (removedCopy) {
          external.dirty = true;
          if (external.versions.length === 0) removeExternals.push(name);
        }
      });

      const lostPools = new Set<string>();
      for (const name of removeExternals) {
        const poolName = scope[name]!.poolName;
        if (poolName !== undefined) lostPools.add(poolName);
        delete scope[name];
      }
      // Nothing dirty is left behind, so mark its pool's siblings dirty or the next init skips the scope.
      if (lostPools.size > 0)
        for (const external of Object.values(scope))
          if (external.poolName !== undefined && lostPools.has(external.poolName))
            external.dirty = true;
    });
  },
  scopeType: function (shareScope?: string) {
    switch (shareScope) {
      case GLOBAL_SCOPE:
      case null:
      case undefined:
        return 'global';
      case STRICT_SCOPE:
        return 'strict';
      default:
        return 'shareScope';
    }
  },
  tryGet: function (external: string, shareScope?: string) {
    return Optional.of(state.doc.shared[shareScope ?? GLOBAL_SCOPE]?.[external]);
  },
  uncommittedScopes: function () {
    return [...state.uncommittedScopes];
  },
  markUndecided: function (shareScope: string) {
    if (state.doc.undecidedScopes.includes(shareScope)) return;
    state.doc.undecidedScopes.push(shareScope);
    state.changed = true;
  },
  isUndecided: function (shareScope: string) {
    return state.doc.undecidedScopes.includes(shareScope);
  },
  markDecided: function (shareScope: string) {
    if (!state.doc.undecidedScopes.includes(shareScope)) return;
    state.doc.undecidedScopes = state.doc.undecidedScopes.filter(s => s !== shareScope);
    state.changed = true;
  },
});

export { createSharedExternalsRepository };
