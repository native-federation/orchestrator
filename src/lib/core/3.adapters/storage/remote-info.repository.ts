import type { RemoteInfo, RemoteName, Remotes } from 'lib/core/1.domain';
import type { ForRemoteInfoStorage } from 'lib/core/2.app/driving-ports/for-remote-info-storage.port';
import * as _path from 'lib/utils/path';
import { Optional } from 'lib/utils/optional';
import type { CacheSection } from './cache.store';

const createRemoteInfoRepository = (): {
  repo: ForRemoteInfoStorage;
  section: CacheSection<'remotes'>;
} => {
  let _cache: Remotes = {};

  let _dirty = false;

  const repo: ForRemoteInfoStorage = {
    contains: function (remoteName: RemoteName) {
      return !!_cache[remoteName];
    },
    remove: function (remoteName: RemoteName) {
      if (remoteName in _cache) {
        delete _cache[remoteName];
        _dirty = true;
      }
      return this;
    },
    addOrUpdate: function (remoteName: string, remote: RemoteInfo) {
      _cache[remoteName] = remote;
      _dirty = true;
      return this;
    },
    tryGet: function (remoteName: RemoteName) {
      return Optional.of(_cache[remoteName]);
    },
    tryGetModule: function (remoteName: RemoteName, exposedModule: string) {
      return Optional.of(_cache[remoteName]?.exposes.find(m => m.moduleName === exposedModule)).map(
        m => _path.join(_cache[remoteName]!.scopeUrl, m.file)
      );
    },
    getModuleEagerChunkUrls: function (remoteName: RemoteName, exposedModule: string) {
      const remote = _cache[remoteName];
      const module = remote?.exposes.find(m => m.moduleName === exposedModule);
      return (module?.eagerChunks ?? []).map(file => _path.join(remote!.scopeUrl, file));
    },
    getAll: function () {
      return _cache;
    },
  };

  const section: CacheSection<'remotes'> = {
    load: doc => {
      _cache = doc.remotes;
      _dirty = false;
    },
    value: () => ({ remotes: _cache }),
    hasChanges: () => _dirty,
    markSaved: () => {
      _dirty = false;
    },
  };

  return { repo, section };
};

export { createRemoteInfoRepository };
