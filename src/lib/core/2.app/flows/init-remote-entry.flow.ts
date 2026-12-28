import type { RemoteEntry } from 'lib/core/1.domain';
import type { FLOW_FACTORY } from '../driver-ports/flow-factory.contract';
import type { InitDriversContract } from '../driver-ports/init/drivers.contract';
import type { InitRemoteEntryFlow } from '../driver-ports/init/flow.contract';

export const createInitRemoteEntryFlow = ({
  flow,
}: FLOW_FACTORY<InitDriversContract>): InitRemoteEntryFlow => {
  const processDynamicRemoteEntry = (remoteEntry: RemoteEntry) =>
    flow
      .updateCache(remoteEntry)
      .then(flow.poolDynamicExternals)
      .then(flow.convertToImportMap)
      .then(importMap =>
        flow
          .commitChanges(importMap, { markUndecided: true })
          .then(() => flow.exposeImportGraph(importMap))
      )
      .catch((error: unknown) =>
        flow
          .rollbackChanges(`[dynamic-init][${remoteEntry.name}]`)
          .then(() => Promise.reject(error))
      );

  // A failed fetch wrote nothing, and rolling it back would drop what a parallel load has not committed yet.
  return (remoteEntryUrl, remote) =>
    flow
      .getRemoteEntry(remoteEntryUrl, remote)
      .then(entry => entry.map(processDynamicRemoteEntry).orElse(Promise.resolve()))
      .then(() => undefined);
};
