import type { ScopedExternals, SharedExternals } from '../externals/external.contract';
import type { RemoteName, Remotes } from '../remote/remote-info.contract';

type FileUrl = string;

export type NFMissingReason =
  | 'no-graph'
  | 'bad-name'
  | 'http'
  | 'network'
  | 'timeout'
  | 'invalid'
  // Open, so a new reason in a minor breaks no exhaustive switch.
  | (string & {});

export type NFGraphRemote = {
  /** The absolute url of its remoteEntry.json. */
  url: string;
  version?: string;
  /** Why it has no graph; absent when its graph was read. */
  missing?: { reason: NFMissingReason; status?: number };
};

export type NFGraphFile = {
  remote: RemoteName;
  entries?: {
    specifier: string;
    packageName: string;
    version: string;
    /** The file this orchestrator maps the name to for this remote, or the specifier when nothing maps it. */
    resolvesTo: string;
  }[];
  exposes?: string[];
  name?: string;
  /** Absent: unknown. Two empty lists: it imports nothing. */
  imports?: { static: string[]; dynamic: string[] };
};

export type NFImportGraph = {
  /** By absolute url, as requested: before redirects. */
  files: Record<FileUrl, NFGraphFile>;
  /** Every stored remote. */
  remotes: Record<RemoteName, NFGraphRemote>;
};

export type NFImportGraphState =
  | { status: 'loading'; startedAt: number }
  | { status: 'done'; startedAt: number; graph: NFImportGraph }
  | { status: 'failed'; startedAt: number; error: string };

/** Not covered by semver. A copy of the stored state, in which the urls of `remotes` are absolute. */
export type ImportGraphSource = {
  remotes: Remotes;
  scoped: ScopedExternals;
  shared: SharedExternals;
  /** An absolute url, or the specifier when nothing maps it. */
  resolve: (specifier: string, fromUrl: FileUrl) => string;
};

export type LoadImportGraph = (source: ImportGraphSource) => Promise<NFImportGraph>;
