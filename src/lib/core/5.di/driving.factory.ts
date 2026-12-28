import type { DrivingContract } from 'lib/core/2.app/driving-ports/driving.contract';
import type { ConfigContract } from 'lib/core/2.app/config/config.contract';
import { createBrowser } from 'lib/core/3.adapters/browser/browser';
import { createVersionCheck } from 'lib/core/3.adapters/checks/version.check';
import { createImportGraphProvider } from 'lib/core/3.adapters/http/import-graph-provider';
import { createManifestProvider } from 'lib/core/3.adapters/http/manifest-provider';
import { createRemoteEntryProvider } from 'lib/core/3.adapters/http/remote-entry-provider';
import { createCacheStore } from 'lib/core/3.adapters/storage/cache.store';
import { createSSEHandler } from 'lib/core/3.adapters/browser/sse-handler';

export const createDriving = (
  config: ConfigContract
): { adapters: DrivingContract; config: ConfigContract } => {
  const adapters = {
    versionCheck: createVersionCheck(),

    manifestProvider: createManifestProvider(),

    remoteEntryProvider: createRemoteEntryProvider(config),

    // Node.js has no page to show a graph of.
    importGraphProvider:
      config.devtools.importGraph && globalThis.document ? createImportGraphProvider() : undefined,

    ...createCacheStore(config),

    browser: createBrowser(config),
    sse: createSSEHandler(config),
  };
  return { adapters, config };
};
