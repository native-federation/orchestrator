import type {
  ImportGraphSource,
  LoadImportGraph,
  NFGraphFile,
  NFGraphRemote,
} from 'lib/core/1.domain/import-graph/import-graph.contract';
import type { RemoteInfo } from 'lib/core/1.domain/remote/remote-info.contract';
import * as _path from 'lib/utils/path';

type Files = Record<string, NFGraphFile>;
type Missing = NFGraphRemote['missing'];

const TIMEOUT_MS = 10_000;

function storedFiles({ remotes, scoped, shared, resolve }: ImportGraphSource): Files {
  const files: Files = {};
  const rowOf = (remote: string, file: string): NFGraphFile =>
    (files[new URL(_path.join(remotes[remote]!.scopeUrl, file)).href] ??= { remote });

  const addEntries = (
    remote: string,
    packageName: string,
    tag: string,
    entries: Record<string, string>
  ): void => {
    if (!remotes[remote]) return;
    for (const [specifier, file] of Object.entries(entries)) {
      const row = rowOf(remote, file);
      row.entries ??= [];
      if (row.entries.some(e => e.specifier === specifier && e.packageName === packageName))
        continue;
      const resolvesTo = resolve(specifier, remotes[remote].scopeUrl);
      row.entries.push({ specifier, packageName, version: String(tag), resolvesTo });
    }
  };

  for (const [remote, { exposes }] of Object.entries(remotes))
    for (const { moduleName, file } of exposes)
      (rowOf(remote, file).exposes ??= []).push(moduleName);
  for (const [remote, externals] of Object.entries(scoped))
    for (const [name, { tag, entries }] of Object.entries(externals))
      addEntries(remote, name, tag, entries);
  for (const externals of Object.values(shared))
    for (const [name, { versions }] of Object.entries(externals))
      for (const { tag, remotes: copies } of versions)
        for (const copy of copies) addEntries(copy.name, name, tag, copy.entries);
  return files;
}

// The names are the remote's own text: one that leaves its folder could pass for another remote's file.
function fileUrl(name: unknown, folder: string): string | undefined {
  if (typeof name !== 'string' || !/^[^/\\?#]+$/.test(name)) return undefined;
  const { href } = new URL(folder + name);
  // `..`, also written as `%2e%2e`, leaves the folder or, at the root of a host, is the folder.
  return href.startsWith(folder) && href !== folder ? href : undefined;
}

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new TypeError('Not an object');
  return value as Record<string, unknown>;
}

type FileImports = Required<Pick<NFGraphFile, 'imports'>> & Pick<NFGraphFile, 'name'>;

function readGraph(
  text: string,
  folder: string,
  resolve: ImportGraphSource['resolve']
): [string, FileImports][] {
  return Object.entries(recordOf(recordOf(JSON.parse(text))['files'])).flatMap(([file, row]) => {
    const { name, static: statics = [], dynamic = [] } = recordOf(row);
    const url = fileUrl(file, folder);
    if (!url) return [];
    const resolved = (list: unknown) => (list as unknown[]).map(s => resolve(String(s), url));
    const imports = { static: resolved(statics), dynamic: resolved(dynamic) };
    return [[url, { ...(name ? { name: String(name) } : {}), imports }]];
  });
}

export const loadImportGraph: LoadImportGraph = async source => {
  const files = storedFiles(source);
  const signal = AbortSignal.timeout(TIMEOUT_MS);

  const addGraph = async (
    remote: string,
    { scopeUrl, importGraph }: RemoteInfo
  ): Promise<Missing> => {
    if (!importGraph) return { reason: 'no-graph' };
    const url = fileUrl(importGraph, scopeUrl);
    if (!url) return { reason: 'bad-name' };

    let text: string;
    try {
      const response = await fetch(url, { cache: 'no-cache', signal });
      if (!response.ok) return { reason: 'http', status: response.status };
      text = await response.text();
    } catch {
      return { reason: signal.aborted ? 'timeout' : 'network' };
    }
    try {
      for (const [file, imports] of readGraph(text, scopeUrl, source.resolve))
        files[file] = { remote, ...files[file], ...imports };
      return undefined;
    } catch {
      return { reason: 'invalid' };
    }
  };

  const remotes = await Promise.all(
    Object.entries(source.remotes).map(async ([name, info]): Promise<[string, NFGraphRemote]> => {
      const missing = await addGraph(name, info);
      return [
        name,
        {
          url: info.remoteEntryUrl,
          ...(info.version ? { version: String(info.version) } : {}),
          ...(missing ? { missing } : {}),
        },
      ];
    })
  );
  return { files, remotes: Object.fromEntries(remotes) };
};
