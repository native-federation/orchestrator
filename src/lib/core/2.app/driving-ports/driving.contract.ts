import type { ForVersionChecking } from './for-version-checking.port';
import type { ForBrowserTasks } from './for-browser-tasks';
import type { ForCacheStorage } from './for-cache-storage.port';
import type { ForProvidingManifest } from './for-providing-manifest.port';
import type { ForProvidingRemoteEntries } from './for-providing-remote-entries.port';
import type { ForRemoteInfoStorage } from './for-remote-info-storage.port';
import type { ForScopedExternalsStorage } from './for-scoped-externals-storage.port';
import type { ForSharedExternalsStorage } from './for-shared-externals-storage.port';
import type { ForProvidingImportGraphs } from './for-providing-import-graphs.port';
import type { ForSSE } from './for-sse.port';

export type DrivingContract = {
  versionCheck: ForVersionChecking;
  manifestProvider: ForProvidingManifest;
  remoteEntryProvider: ForProvidingRemoteEntries;
  cache: ForCacheStorage;
  remoteInfoRepo: ForRemoteInfoStorage;
  scopedExternalsRepo: ForScopedExternalsStorage;
  sharedExternalsRepo: ForSharedExternalsStorage;
  browser: ForBrowserTasks;
  sse: ForSSE;
  // Optional: without it, such as on Node.js, no import graph is published.
  importGraphProvider?: ForProvidingImportGraphs;
};
