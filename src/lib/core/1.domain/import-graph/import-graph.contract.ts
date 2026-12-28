import type { RemoteName } from '../remote/remote-info.contract';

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

export type NFGraphBuild =
  | 'package'
  | 'pool'
  | 'all'
  | 'exposed'
  // Open, for the same reason.
  | (string & {});

export type NFGraphRemote = {
  /** The absolute url of its remoteEntry.json. */
  url: string;
  version?: string;
  /** Why it has no graph; absent when its graph was read. */
  missing?: { reason: NFMissingReason; status?: number };
  /** What was built together, by the build's own names. Absent: unknown, as in the graphs of older builds. */
  bundles?: Record<string, { build: NFGraphBuild; files: FileUrl[] }>;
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

/** Not covered by semver. The text of a remote's graph, or why there is none. */
export type FetchedGraph = { text: string } | { missing: NonNullable<NFGraphRemote['missing']> };
