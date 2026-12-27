import type { RemoteInfo, RemoteName } from 'lib/core/1.domain';
import type { ForRemoteInfoStorage } from 'lib/core/2.app/driving-ports/for-remote-info-storage.port';
import * as _path from 'lib/utils/path';
import { Optional } from 'lib/utils/optional';
import type { CacheState } from './cache.store';

const createRemoteInfoRepository = (state: CacheState): ForRemoteInfoStorage => ({
  contains: function (remoteName: RemoteName) {
    return !!state.doc.remotes[remoteName];
  },
  remove: function (remoteName: RemoteName) {
    if (remoteName in state.doc.remotes) {
      delete state.doc.remotes[remoteName];
      state.changed = true;
    }
    return this;
  },
  addOrUpdate: function (remoteName: string, remote: RemoteInfo) {
    state.doc.remotes[remoteName] = remote;
    state.changed = true;
    return this;
  },
  tryGet: function (remoteName: RemoteName) {
    return Optional.of(state.doc.remotes[remoteName]);
  },
  tryGetModule: function (remoteName: RemoteName, exposedModule: string) {
    return Optional.of(
      state.doc.remotes[remoteName]?.exposes.find(m => m.moduleName === exposedModule)
    ).map(m => _path.join(state.doc.remotes[remoteName]!.scopeUrl, m.file));
  },
  getModuleEagerChunkUrls: function (remoteName: RemoteName, exposedModule: string) {
    const remote = state.doc.remotes[remoteName];
    const module = remote?.exposes.find(m => m.moduleName === exposedModule);
    return (module?.eagerChunks ?? []).map(file => _path.join(remote!.scopeUrl, file));
  },
  getAll: function () {
    return state.doc.remotes;
  },
});

export { createRemoteInfoRepository };
