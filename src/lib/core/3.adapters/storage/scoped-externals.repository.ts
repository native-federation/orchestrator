import type { ForScopedExternalsStorage } from 'lib/core/2.app/driving-ports/for-scoped-externals-storage.port';
import type { RemoteName, ScopedVersion } from 'lib/core/1.domain';
import { Optional } from 'lib/utils/optional';
import type { CacheState } from './cache.store';

const createScopedExternalsRepository = (state: CacheState): ForScopedExternalsStorage => ({
  addExternal: function (remoteName: RemoteName, external: string, version: ScopedVersion) {
    if (!state.doc.scoped[remoteName]) state.doc.scoped[remoteName] = {};
    state.doc.scoped[remoteName][external] = version;
    state.changed = true;
    return this;
  },
  remove: function (remoteName: RemoteName) {
    if (remoteName in state.doc.scoped) {
      delete state.doc.scoped[remoteName];
      state.changed = true;
    }
    return this;
  },
  getAll: function () {
    return state.doc.scoped;
  },
  tryGet: function (remoteName: string) {
    return Optional.of(state.doc.scoped[remoteName]);
  },
});

export { createScopedExternalsRepository };
