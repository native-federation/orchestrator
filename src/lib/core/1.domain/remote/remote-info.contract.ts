import type { RemoteEntryUrl } from '../remote-entry/manifest.contract';
import type { RemoteModule } from './remote-module.contract';

export type RemoteName = string;

export type RemoteScope = string;

// `hashes` is `[file, hash, file, hash, …]`: a runtime load rewrites the whole cache, and flat is cheaper.
export type HashRow = { packages?: string[]; hashes: string[] };

export type RemoteInfo = {
  remoteEntryUrl: RemoteEntryUrl;
  scopeUrl: RemoteScope;
  version?: string;
  exposes: RemoteModule[];
  integrity?: HashRow[];
  chunkImports?: Record<string, string>;
  importGraph?: string;
};

export type Remotes = Record<string, RemoteInfo>;
