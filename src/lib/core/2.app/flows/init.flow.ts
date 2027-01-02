import type { FederationManifest, RemoteEntry } from 'lib/core/1.domain';
import type { ImportMap } from 'lib/core/1.domain/import-map/import-map.contract';
import type { FLOW_FACTORY } from '../driver-ports/flow-factory.contract';
import type { InitDriversContract } from '../driver-ports/init/drivers.contract';
import type { FailedRemote } from 'lib/core/init-federation.contract';
import type { InitFlow } from '../driver-ports/init/flow.contract';
import { NFError } from 'lib/core/native-federation.error';

export const createInitFlow = ({
  flow,
  adapters,
  config,
}: FLOW_FACTORY<InitDriversContract>): InitFlow => {
  const resolveImportMap = async (
    remotesOrManifestUrl: string | FederationManifest,
    isRetry = false
  ): Promise<{ importMap: ImportMap; failedRemotes: FailedRemote[] }> => {
    const failedRemotes: FailedRemote[] = [];
    let remoteEntries: RemoteEntry[] | undefined;

    try {
      remoteEntries = await flow.getRemoteEntries(remotesOrManifestUrl, failed =>
        failedRemotes.push(failed)
      );
      const importMap = await flow
        .processRemoteEntries(remoteEntries)
        .then(flow.poolSharedExternals)
        .then(flow.determineSharedExternals)
        .then(flow.decideServingBuilds)
        .then(flow.generateImportMap);
      return { importMap, failedRemotes };
    } catch (error) {
      // Any other error while fetching comes from reading a damaged cache.
      const requestFailed = !remoteEntries && error instanceof NFError;
      // A page keeps the builds of its first map, and a cold election would not know them.
      if (isRetry || requestFailed || adapters.browser.hasImportMap()) throw error;

      const storedRemotes = adapters.cache.startCold();
      if (storedRemotes.length === 0) throw error;
      config.log.warn(
        0,
        `Init failed on the stored cache, starting again without it. Stored remotes: ${storedRemotes.join(', ')}.`,
        error
      );
      const retried = await resolveImportMap(remotesOrManifestUrl, true);
      // Another init may have set its map while this one fetched again.
      if (adapters.browser.hasImportMap()) throw error;
      return retried;
    }
  };

  return remotesOrManifestUrl =>
    resolveImportMap(remotesOrManifestUrl).then(({ importMap, failedRemotes }) =>
      flow
        .commitChanges(importMap, { override: true })
        .then(() => flow.exposeImportGraph(importMap, { publish: true }))
        .then(flow.exposeModuleLoader)
        .then(access => ({
          config,
          adapters,
          failedRemotes,
          ...access,
        }))
    );
};
