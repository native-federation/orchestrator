import type { FetchedRemoteEntry } from 'lib/core/1.domain/remote-entry/remote-entry.contract';

export type ForProvidingRemoteEntries = {
  provide: (remoteEntryUrl: string, opts?: { integrity?: string }) => Promise<FetchedRemoteEntry>;
};
