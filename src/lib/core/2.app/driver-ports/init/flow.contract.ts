import type { FederationManifest } from 'lib/core/1.domain';
import type { FailedRemote } from 'lib/core/init-federation.contract';
import type { RemoteModuleAccess } from './for-exposing-module-loader.port';

export type InitResult = RemoteModuleAccess & { failedRemotes: readonly FailedRemote[] };

export type InitFlow = (remotesOrManifestUrl: string | FederationManifest) => Promise<InitResult>;

export type RemoteRef = string | { name?: string; integrity?: string };

export type DynamicInitResult<TFederationResult = {}> = TFederationResult & {
  initRemoteEntry: (
    remoteEntryUrl: string,
    remote?: RemoteRef
  ) => Promise<DynamicInitResult<TFederationResult>>;
};

export type InitRemoteEntryFlow = (remoteEntryUrl: string, remote?: RemoteRef) => Promise<void>;
