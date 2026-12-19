import {
  GLOBAL_SCOPE,
  type Remotes,
  type ScopedExternals,
  type SharedExternals,
} from 'lib/core/1.domain';
import { STORAGE_KEYS, type StorageConfig } from 'lib/core/2.app/config/storage.contract';
import type { ForCacheStorage } from 'lib/core/2.app/driving-ports/for-cache-storage.port';
import { createCacheState } from './cache-state';
import { createRemoteInfoRepository } from './remote-info.repository';
import { createScopedExternalsRepository } from './scoped-externals.repository';
import { createSharedExternalsRepository } from './shared-externals.repository';

export type CacheDocument = {
  version: string;
  undecidedScopes: string[];
  remotes: Remotes;
  scoped: ScopedExternals;
  shared: SharedExternals;
};

// `load` takes ownership of the document's objects: the repository edits them in place.
export type CacheSection<TField extends keyof CacheDocument> = {
  load: (doc: CacheDocument) => void;
  value: () => Pick<CacheDocument, TField>;
  hasChanges: () => boolean;
  markSaved: () => void;
};

export const createCacheStore = (config: StorageConfig) => {
  const remotesEntry = config.storage<Remotes>(STORAGE_KEYS.remotes, {});
  const scopedEntry = config.storage<ScopedExternals>(STORAGE_KEYS.scopedExternals, {});
  const sharedEntry = config.storage<SharedExternals>(STORAGE_KEYS.sharedExternals, {
    [GLOBAL_SCOPE]: {},
  });
  const cacheState = createCacheState(config.storage);

  const remoteInfo = createRemoteInfoRepository();
  const scopedExternals = createScopedExternalsRepository();
  const sharedExternals = createSharedExternalsRepository();
  const sections = [remoteInfo.section, scopedExternals.section, sharedExternals.section];

  if (config.clearStorage) {
    remotesEntry.clear();
    scopedEntry.clear();
    sharedEntry.clear();
    cacheState.update({ undecidedScopes: [] });
  }

  let storedMarks: string[] = [];

  const load = (): void => {
    const state = cacheState.read();
    const doc: CacheDocument = {
      version: state.version ?? '',
      undecidedScopes: state.undecidedScopes ?? [],
      remotes: remotesEntry.get() ?? {},
      scoped: scopedEntry.get() ?? {},
      shared: sharedEntry.get() ?? { [GLOBAL_SCOPE]: {} },
    };
    storedMarks = [...doc.undecidedScopes];
    sections.forEach(section => section.load(doc));
  };

  load();

  const cache: ForCacheStorage = {
    // Records before marks: should their write throw, the stored marks still send the next init to decide them.
    commit: () => {
      if (remoteInfo.section.hasChanges()) remotesEntry.set(remoteInfo.section.value().remotes);
      if (scopedExternals.section.hasChanges())
        scopedEntry.set(scopedExternals.section.value().scoped);
      const { shared, undecidedScopes } = sharedExternals.section.value();
      if (sharedExternals.repo.uncommittedScopes().length > 0) sharedEntry.set(shared);
      if (undecidedScopes.join('\n') !== storedMarks.join('\n')) {
        cacheState.update({ undecidedScopes });
        storedMarks = undecidedScopes;
      }
      sections.forEach(section => section.markSaved());
    },
    rollback: load,
  };

  return {
    cache,
    remoteInfoRepo: remoteInfo.repo,
    scopedExternalsRepo: scopedExternals.repo,
    sharedExternalsRepo: sharedExternals.repo,
  };
};
