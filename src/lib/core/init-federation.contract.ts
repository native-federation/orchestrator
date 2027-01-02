import type { RemoteEntryUrl } from './1.domain/remote-entry/manifest.contract';
import type { RemoteName } from './1.domain/remote/remote-info.contract';
import type { ConfigContract } from './2.app/config/config.contract';
import type { DrivingContract } from './2.app/driving-ports/driving.contract';
import type { DynamicInitResult } from './2.app/driver-ports/init/flow.contract';

export type LoadRemoteModule = <TModule = unknown>(
  remoteName: string,
  exposedModule: string
) => Promise<TModule>;

// A hint: never rejects, and does nothing for a module it cannot find.
export type PreloadRemoteModule = (remoteName: string, exposedModule: string) => void;

export type LoadRemoteModuleOf<TModule> = (
  remoteName: string,
  exposedModule: string
) => Promise<TModule>;

export type FailedRemote = {
  name: RemoteName;
  url: RemoteEntryUrl;
  integrity?: string;
  host?: true;
  error: Error;
};

export type NativeFederationResult = DynamicInitResult<{
  config: ConfigContract;
  adapters: DrivingContract;
  loadRemoteModule: LoadRemoteModule;
  load: LoadRemoteModule;
  preloadRemoteModule: PreloadRemoteModule;
  failedRemotes: readonly FailedRemote[];
  hasRemote: (remoteName: RemoteName) => boolean;
  as: <TModule = unknown>() => {
    loadRemoteModule: LoadRemoteModuleOf<TModule>;
    load: LoadRemoteModuleOf<TModule>;
  };
}>;
