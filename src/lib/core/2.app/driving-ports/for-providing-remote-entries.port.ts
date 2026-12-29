import type { FetchedRemoteEntry } from 'lib/core/1.domain/remote-entry/remote-entry.contract';

export type ProvideRemoteEntryOptions = {
  integrity?: string;
  /** For the request only: keep it out of the entry's `url`, which its files are resolved against. */
  cacheTag?: string;
};

export type ForProvidingRemoteEntries = {
  provide: (
    remoteEntryUrl: string,
    opts?: ProvideRemoteEntryOptions
  ) => Promise<FetchedRemoteEntry>;
};
