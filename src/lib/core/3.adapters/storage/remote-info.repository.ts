import type { RemoteInfo, RemoteName, Remotes } from 'lib/core/1.domain';
import {
  STORAGE_KEYS,
  type StorageConfig,
  type StorageEntry,
} from 'lib/core/2.app/config/storage.contract';
import type { ForRemoteInfoStorage } from 'lib/core/2.app/driving-ports/for-remote-info-storage.port';
import { initialChunkFiles } from 'lib/core/1.domain/import-map/chunks';
import * as _path from 'lib/utils/path';
import { Optional } from 'lib/utils/optional';

const createRemoteInfoRepository = (config: StorageConfig): ForRemoteInfoStorage => {
  const STORAGE: StorageEntry<Remotes> = config.storage(STORAGE_KEYS.remotes, {});
  if (config.clearStorage) STORAGE.clear();

  let _cache: Remotes = STORAGE.get() ?? {};

  let _dirty = false;

  return {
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
    getModuleInitialChunkUrls: function (remoteName: RemoteName, exposedModule: string) {
      const remote = _cache[remoteName];
      const module = remote?.exposes.find(m => m.moduleName === exposedModule);
      return initialChunkFiles(module?.chunks).map(file => _path.join(remote!.scopeUrl, file));
    },
    getAll: function () {
      return _cache;
    },
    commit: function () {
      if (!_dirty) return this;
      STORAGE.set(_cache);
      _dirty = false;
      return this;
    },
    rollback: function () {
      _cache = STORAGE.get() ?? {};
      _dirty = false;
      return this;
    },
  };
};

export { createRemoteInfoRepository };
