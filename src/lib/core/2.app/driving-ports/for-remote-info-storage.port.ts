import type {
  RemoteInfo,
  RemoteName,
  Remotes,
} from 'lib/core/1.domain/remote/remote-info.contract';
import type { Optional } from 'lib/utils/optional';

export type ForRemoteInfoStorage = {
  contains: (remoteName: RemoteName) => boolean;
  tryGet: (remoteName: RemoteName) => Optional<RemoteInfo>;
  remove: (remoteName: RemoteName) => ForRemoteInfoStorage;
  tryGetModule: (remoteName: RemoteName, exposedModule: string) => Optional<string>;
  // Joined like `tryGetModule`, so each URL is the one the module's import requests; empty when unknown.
  getModuleInitialChunkUrls: (remoteName: RemoteName, exposedModule: string) => string[];
  addOrUpdate: (remoteName: string, remote: RemoteInfo) => ForRemoteInfoStorage;
  getAll: () => Remotes;
  commit: () => ForRemoteInfoStorage;
  rollback: () => ForRemoteInfoStorage;
};
