import type { ScopedExternals, SharedExternals } from '../externals/external.contract';
import type { RemoteInfo, Remotes } from '../remote/remote-info.contract';
import type {
  FetchedGraph,
  NFGraphFile,
  NFGraphRemote,
  NFImportGraph,
} from './import-graph.contract';
import { parseUrl } from '../import-map/resolve-specifier';
import * as _path from 'lib/utils/path';

type Files = NFImportGraph['files'];
type GraphResult = Pick<NFGraphRemote, 'bundles' | 'missing'>;
type Resolve = (specifier: string, fromUrl: string) => string;

/** The stored state, in which the urls of `remotes` are absolute, unless they can't be. */
export type StoredPage = { remotes: Remotes; scoped: ScopedExternals; shared: SharedExternals };

function storedFiles({ remotes, scoped, shared }: StoredPage, resolve: Resolve): Files {
  const files: Files = {};
  // An entry is the remote's own text, so its file can be anything.
  const rowOf = (remote: string, file: unknown): NFGraphFile | undefined => {
    const folder = parseUrl(remotes[remote]!.scopeUrl);
    if (!folder || typeof file !== 'string') return undefined;
    return (files[new URL(_path.join(folder, file)).href] ??= { remote });
  };

  const addEntries = (
    remote: string,
    packageName: string,
    tag: string,
    entries: Record<string, string>
  ): void => {
    if (!remotes[remote]) return;
    for (const [specifier, file] of Object.entries(entries)) {
      const row = rowOf(remote, file);
      if (!row) continue;
      row.entries ??= [];
      if (row.entries.some(e => e.specifier === specifier && e.packageName === packageName))
        continue;
      const resolvesTo = resolve(specifier, remotes[remote].scopeUrl);
      row.entries.push({ specifier, packageName, version: String(tag), resolvesTo });
    }
  };

  for (const [remote, { exposes }] of Object.entries(remotes))
    for (const { moduleName, file } of exposes) {
      const row = rowOf(remote, file);
      if (row) (row.exposes ??= []).push(moduleName);
    }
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

export const graphUrlOf = ({ importGraph, scopeUrl }: RemoteInfo): string | undefined =>
  parseUrl(scopeUrl) && fileUrl(importGraph, scopeUrl);

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new TypeError('Not an object');
  return value as Record<string, unknown>;
}

// All or none: a bundle that silently misses would look like files that were built apart.
function readBundles(bundles: unknown, folder: string): Pick<NFGraphRemote, 'bundles'> {
  try {
    const rows = Object.entries(recordOf(bundles)).map(([name, bundle]) => {
      const { build, files } = recordOf(bundle);
      if (typeof build !== 'string' || !Array.isArray(files)) throw new TypeError('Not a bundle');
      return [name, { build, files: files.flatMap(file => fileUrl(file, folder) ?? []) }] as const;
    });
    return { bundles: Object.fromEntries(rows) };
  } catch {
    return {};
  }
}

function readGraph(text: string, folder: string, resolve: Resolve) {
  const graph = recordOf(JSON.parse(text));
  const rows = Object.entries(recordOf(graph['files'])).flatMap(([file, row]) => {
    const { name, static: statics = [], dynamic = [] } = recordOf(row);
    const url = fileUrl(file, folder);
    if (!url) return [];
    const resolved = (list: unknown) => (list as unknown[]).map(s => resolve(String(s), url));
    const imports = { static: resolved(statics), dynamic: resolved(dynamic) };
    return [[url, { ...(name ? { name: String(name) } : {}), imports }] as const];
  });
  return { rows, ...readBundles(graph['bundles'], folder) };
}

/** `graphs` holds an answer for each `graphUrlOf` a remote. */
export function buildImportGraph(
  page: StoredPage,
  resolve: Resolve,
  graphs: Record<string, FetchedGraph>
): NFImportGraph {
  const files = storedFiles(page, resolve);

  const addGraph = (remote: string, info: RemoteInfo): GraphResult => {
    if (!parseUrl(info.scopeUrl)) return { missing: { reason: 'invalid' } };
    if (!info.importGraph) return { missing: { reason: 'no-graph' } };
    const url = graphUrlOf(info);
    if (!url) return { missing: { reason: 'bad-name' } };
    const graph = graphs[url]!;
    if ('missing' in graph) return { missing: graph.missing };
    try {
      const { rows, ...bundles } = readGraph(graph.text, info.scopeUrl, resolve);
      for (const [file, imports] of rows) files[file] = { remote, ...files[file], ...imports };
      return bundles;
    } catch {
      return { missing: { reason: 'invalid' } };
    }
  };

  const remotes: NFImportGraph['remotes'] = {};
  for (const [name, info] of Object.entries(page.remotes)) {
    const version: unknown = info.version;
    remotes[name] = {
      url: info.remoteEntryUrl,
      ...(version && typeof version !== 'object' ? { version: String(version) } : {}),
      ...addGraph(name, info),
    };
  }
  return { files, remotes };
}
