import type { ScopedExternals } from 'lib/core/1.domain/externals/external.contract';
import type { ForScopedExternalsStorage } from 'lib/core/2.app/driving-ports/for-scoped-externals-storage.port';
import type { RemoteName, ScopedVersion } from 'lib/core/1.domain';
import { Optional } from 'lib/utils/optional';
import type { CacheSection } from './cache.store';

const createScopedExternalsRepository = (): {
  repo: ForScopedExternalsStorage;
  section: CacheSection<'scoped'>;
} => {
  let _cache: ScopedExternals = {};

  let _dirty = false;

  const repo: ForScopedExternalsStorage = {
    addExternal: function (remoteName: RemoteName, external: string, version: ScopedVersion) {
      if (!_cache[remoteName]) _cache[remoteName] = {};
      _cache[remoteName][external] = version;
      _dirty = true;
      return this;
    },
    remove: function (remoteName: RemoteName) {
      if (remoteName in _cache) {
        delete _cache[remoteName];
        _dirty = true;
      }
      return this;
    },
    getAll: function () {
      return _cache;
    },
    tryGet: function (remoteName: string) {
      return Optional.of(_cache[remoteName]);
    },
  };

  const section: CacheSection<'scoped'> = {
    load: doc => {
      _cache = doc.scoped;
      _dirty = false;
    },
    value: () => ({ scoped: _cache }),
    hasChanges: () => _dirty,
    markSaved: () => {
      _dirty = false;
    },
  };

  return { repo, section };
};

export { createScopedExternalsRepository };
