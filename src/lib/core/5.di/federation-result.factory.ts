import type { ConfigContract } from '../2.app/config/config.contract';
import type { DrivingContract } from '../2.app/driving-ports/driving.contract';
import type { InitRemoteEntryFlow, RemoteRef } from '../2.app/driver-ports/init/flow.contract';
import type {
  FailedRemote,
  LoadRemoteModule,
  LoadRemoteModuleOf,
  NativeFederationResult,
  PreloadRemoteModule,
} from '../init-federation.contract';

export { createStateDump } from '../2.app/steps/rollback-changes';

export const createFederationResult = ({
  config,
  adapters,
  loadRemoteModule,
  // A host composing init by hand may not pass these.
  preloadRemoteModule = () => {},
  failedRemotes = [],
  initRemoteEntryFlow,
  afterInitRemoteEntry,
}: {
  config: ConfigContract;
  adapters: DrivingContract;
  loadRemoteModule: LoadRemoteModule;
  preloadRemoteModule?: PreloadRemoteModule;
  failedRemotes?: readonly FailedRemote[];
  initRemoteEntryFlow: InitRemoteEntryFlow;
  afterInitRemoteEntry?: () => Promise<unknown>;
}): NativeFederationResult => {
  const initRemoteEntry = async (
    remoteEntryUrl: string,
    remote?: RemoteRef
  ): Promise<NativeFederationResult> => {
    await initRemoteEntryFlow(remoteEntryUrl, remote);
    await afterInitRemoteEntry?.();
    return result;
  };

  const result: NativeFederationResult = {
    config,
    adapters,
    loadRemoteModule,
    load: loadRemoteModule,
    preloadRemoteModule,
    failedRemotes,
    hasRemote: remoteName => adapters.remoteInfoRepo.contains(remoteName),
    as: <TModule = unknown>() => ({
      loadRemoteModule: loadRemoteModule as LoadRemoteModuleOf<TModule>,
      load: loadRemoteModule as LoadRemoteModuleOf<TModule>,
    }),
    initRemoteEntry,
  };

  return result;
};
