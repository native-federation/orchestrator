import {
  GLOBAL_SCOPE,
  type Remotes,
  type ScopedExternals,
  type SharedExternals,
} from 'lib/core/1.domain';
import { CACHE_KEY, type StorageConfig } from 'lib/core/2.app/config/storage.contract';
import type { ForCacheStorage } from 'lib/core/2.app/driving-ports/for-cache-storage.port';
import { ORCHESTRATOR_VERSION } from 'lib/core/2.app/config/orchestrator-version';
import { createRemoteInfoRepository } from './remote-info.repository';
import { createScopedExternalsRepository } from './scoped-externals.repository';
import { createSharedExternalsRepository } from './shared-externals.repository';

// `version` is the orchestrator version that wrote the document: any other drops the whole cache, since a warm
// init never refetches a remote it still has. `undecidedScopes` are the share scopes a runtime load wrote since
// their serving builds were last decided.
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

const emptyCache = (): CacheDocument => ({
  version: ORCHESTRATOR_VERSION,
  undecidedScopes: [],
  remotes: {},
  scoped: {},
  shared: { [GLOBAL_SCOPE]: {} },
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const parseCache = (value: unknown): CacheDocument | undefined => {
  if (!isObject(value) || value['version'] !== ORCHESTRATOR_VERSION) return undefined;
  const { undecidedScopes, remotes, scoped, shared } = value;
  if (
    !Array.isArray(undecidedScopes) ||
    !isObject(remotes) ||
    !isObject(scoped) ||
    !isObject(shared)
  )
    return undefined;
  return value as CacheDocument;
};

// The keys orchestrator 4 and the earlier 5.0.0 prereleases wrote. Only emptied, so a cache left at full size next to
// `cache` cannot keep the quota full; nothing reads them.
const OLD_KEYS = [
  'remotes',
  'shared-externals',
  'scoped-externals',
  'cache-state',
  'shared-chunks',
];

const holdsSomething = (old: { get: () => unknown }): boolean => {
  try {
    const value = old.get();
    return value !== null && value !== undefined;
  } catch {
    return true;
  }
};

const freeOldKeys = (config: StorageConfig): void =>
  OLD_KEYS.map(key => config.storage<unknown>(key, null))
    .filter(holdsSomething)
    .forEach(old => old.set(null));

export const createCacheStore = (config: StorageConfig) => {
  const entry = config.storage<unknown>(CACHE_KEY, null);

  const remoteInfo = createRemoteInfoRepository();
  const scopedExternals = createScopedExternalsRepository();
  const sharedExternals = createSharedExternalsRepository();
  const sections = [remoteInfo.section, scopedExternals.section, sharedExternals.section];

  // `null` when the key holds nothing; `undefined` when it holds something unreadable, foreign or stale.
  const readCache = (): CacheDocument | null | undefined => {
    try {
      const value = entry.get();
      return value === null || value === undefined ? null : parseCache(value);
    } catch {
      return undefined;
    }
  };

  // Names only: the repositories edit the document in place.
  let savedRemotes: string[] = [];

  const load = (doc: CacheDocument): void => {
    sections.forEach(section => section.load(doc));
    savedRemotes = Object.keys(doc.remotes);
  };

  const dropUnsavedRemotes = (): void => {
    const unsaved = new Set(Object.keys(remoteInfo.repo.getAll()));
    savedRemotes.forEach(name => unsaved.delete(name));
    unsaved.forEach(name => {
      remoteInfo.repo.remove(name);
      scopedExternals.repo.remove(name);
    });
    sharedExternals.repo.removeFromAllScopes(unsaved);
  };

  const opened = config.clearStorage ? undefined : readCache();
  if (!opened) freeOldKeys(config);
  if (opened === undefined) entry.set(emptyCache());
  load(opened ?? emptyCache());

  const cache: ForCacheStorage = {
    commit: () => {
      if (!sections.some(section => section.hasChanges())) return;
      const { undecidedScopes, shared } = sharedExternals.section.value();
      const doc: CacheDocument = {
        version: ORCHESTRATOR_VERSION,
        undecidedScopes,
        ...remoteInfo.section.value(),
        ...scopedExternals.section.value(),
        shared,
      };
      entry.set(doc);
      sections.forEach(section => section.markSaved());
      savedRemotes = Object.keys(doc.remotes);
    },
    // Read again: another tab may have committed. No remotes where this page saved some: the storage was cleared.
    rollback: () => {
      const stored = readCache() ?? emptyCache();
      if (savedRemotes.length > 0 && Object.keys(stored.remotes).length === 0) dropUnsavedRemotes();
      else load(stored);
    },
  };

  return {
    cache,
    remoteInfoRepo: remoteInfo.repo,
    scopedExternalsRepo: scopedExternals.repo,
    sharedExternalsRepo: sharedExternals.repo,
  };
};
