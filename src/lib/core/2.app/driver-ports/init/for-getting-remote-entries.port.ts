import type { RemoteEntry } from 'lib/core/1.domain/remote-entry/remote-entry.contract';
import type { FederationManifest } from 'lib/core/1.domain/remote-entry/manifest.contract';
import type { FailedRemote } from 'lib/core/init-federation.contract';

export type ForGettingRemoteEntries = (
  remotesOrManifestUrl: string | FederationManifest,
  onFailure?: (failed: FailedRemote) => void
) => Promise<RemoteEntry[]>;
