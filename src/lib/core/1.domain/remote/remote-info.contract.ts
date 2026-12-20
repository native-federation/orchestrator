import type { RemoteEntryUrl } from '../remote-entry/manifest.contract';
import type { RemoteModule } from './remote-module.contract';

export type RemoteName = string;

export type RemoteScope = string;

export type RemoteIntegrity = Record<string, string>;

export type RemoteInfo = {
  remoteEntryUrl: RemoteEntryUrl;
  scopeUrl: RemoteScope;
  version?: string;
  exposes: RemoteModule[];
  integrity?: RemoteIntegrity;
  chunkImports?: Record<string, string>;
};

export type Remotes = Record<string, RemoteInfo>;
