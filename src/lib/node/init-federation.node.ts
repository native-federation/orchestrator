import type { FederationManifest } from 'lib/core/1.domain';
import type { NFOptions, ConfigContract } from 'lib/core/2.app/config/config.contract';
import type { DrivingContract } from 'lib/core/2.app/driving-ports/driving.contract';
import type { NativeFederationResult } from 'lib/core/init-federation.contract';

import { createBrowser } from 'lib/core/3.adapters/browser/browser';
import { createVersionCheck } from 'lib/core/3.adapters/checks/version.check';
import { createFsManifestProvider } from './adapters/fs-manifest-provider';
import { createFsRemoteEntryProvider } from './adapters/fs-remote-entry-provider';
import { createNoopSSE } from './adapters/noop-sse';
import { createCacheStore } from 'lib/core/3.adapters/storage/cache.store';

import { createConfigHandlers } from 'lib/core/5.di/config.factory';
import { resolveCacheTag } from 'lib/core/2.app/config/resolve-cache-tag';
import { createInitFlow } from 'lib/core/2.app/flows/init.flow';
import { createInitRemoteEntryFlow } from 'lib/core/2.app/flows/init-remote-entry.flow';
import { INIT_FLOW_FACTORY } from 'lib/core/5.di/init.factory';
import { createFederationResult, createStateDump } from 'lib/core/5.di/federation-result.factory';
import { useNodeImportMap } from './use-node';
import { resolveHostInstances, type HostInstancesOption } from './resolve-host-instances';
import { normalizeHostRemoteEntry } from './utils/to-url';

export type { HostInstancesOption } from './resolve-host-instances';

export type InitNodeFederationOptions = NFOptions & {
  /**
   * Bridge specifiers to instances already loaded in the host process (dev).
   *
   * The host's instances are published on `globalThis.__NF_HOST_INSTANCES__`
   * and the node loader synthesizes a re-export module for each specifier
   * instead of resolving it through the import map, so remotes share the host's
   * singletons, e.g. `{ load: s => import(s) }`. Needs `hostRemoteEntry`: `load` is called for each
   * shared singleton that entry lists.
   *
   * `load` runs before the import map exists, so an `import()` in it gets whatever `node_modules` holds:
   * use it only when the host itself runs from there (dev), never in a production or `--import` preload.
   *
   * Bypasses the version resolver, the import map and integrity checks. Exports are value snapshots, not
   * live bindings, so not for packages that reassign their exports after init. Omit in production: the
   * import map already gives one instance of each shared package.
   */
  hostInstances?: HostInstancesOption;
};

const HOST_INSTANCES_GLOBAL = '__NF_HOST_INSTANCES__';

const buildNodeAdapters = (config: ConfigContract): DrivingContract => ({
  versionCheck: createVersionCheck(),
  manifestProvider: createFsManifestProvider(config),
  remoteEntryProvider: createFsRemoteEntryProvider(config),
  ...createCacheStore(config),
  browser: createBrowser(config),
  sse: createNoopSSE(),
});

const initNodeFederation = (
  remotesOrManifestUrl: string | FederationManifest,
  options: InitNodeFederationOptions = {}
): Promise<NativeFederationResult> => {
  const nodeConfig = useNodeImportMap();

  const hostRemoteEntry = normalizeHostRemoteEntry(options.hostRemoteEntry);

  const config = createConfigHandlers({
    ...options,
    hostRemoteEntry,
    loadModuleFn: options.loadModuleFn ?? nodeConfig.loadModuleFn,
    setImportMapFn: options.setImportMapFn ?? nodeConfig.setImportMapFn,
    reloadBrowserFn: options.reloadBrowserFn ?? nodeConfig.reloadBrowserFn,
    preloadModulesFn: options.preloadModulesFn ?? nodeConfig.preloadModulesFn,
    sse: false,
  });

  const factory = INIT_FLOW_FACTORY({ adapters: buildNodeAdapters(config), config });
  const { adapters } = factory;

  const hostInstancesReady = (async () => {
    const instances = await resolveHostInstances(options.hostInstances, {
      remoteEntryProvider: adapters.remoteEntryProvider,
      hostRemoteEntry,
      cacheTag: config.hostRemoteEntry
        ? resolveCacheTag(config, config.hostRemoteEntry.name)
        : undefined,
      log: config.log,
    });
    if (!instances || Object.keys(instances).length === 0) return;

    const globals = globalThis as Record<string, unknown>;
    globals[HOST_INSTANCES_GLOBAL] = {
      ...((globals[HOST_INSTANCES_GLOBAL] as Record<string, object> | undefined) ?? {}),
      ...instances,
    };
    const keys = Object.fromEntries(
      Object.entries(instances).map(([specifier, ns]) => [specifier, Object.keys(ns)])
    );
    await nodeConfig.setHostInstancesFn(keys);
  })();

  const initFlow = createInitFlow(factory);
  const initRemoteEntryFlow = createInitRemoteEntryFlow(factory);

  return hostInstancesReady
    .then(() => initFlow(remotesOrManifestUrl))
    .then(access => nodeConfig.nodeLoader.ready().then(() => access))
    .then(access =>
      createFederationResult({
        config,
        adapters,
        ...access,
        initRemoteEntryFlow,
        afterInitRemoteEntry: () => nodeConfig.nodeLoader.ready(),
      })
    )
    .catch(e => {
      createStateDump(config, adapters)(`[init] STATE DUMP`);
      return Promise.reject(e);
    });
};

export { initNodeFederation };
