import type { DenseSharedInfo, ImportMap, RemoteEntry } from 'lib/core/1.domain';
import { initFederation } from 'lib/core/init-federation';
import { globalThisStorageEntry } from 'lib/core/4.config/storage';
import { resolverOf } from 'lib/testing/pooling/page-graph';

/**
 * Pages over builds whose files say what they import, so a spec can follow every script a page can fetch and see
 * which ones an `Integrity-Policy` would block. Runs the public API: the maps are the ones a browser gets.
 */

type Url = string;
type Hashed = { integrity: Record<string, string> };

export type Build = {
  entry: RemoteEntry & Hashed;
  scopeUrl: Url;
  // What each file imports, by URL: bare, or relative as a build writes them.
  imports: Map<Url, string[]>;
};

export type Dep = {
  version: string;
  range?: string;
  strict?: boolean;
  singleton?: boolean;
  shareScope?: string;
  pool?: string;
  preload?: true;
  // Secondary entrypoints, shipped in the same record.
  subs?: string[];
  // Other shared packages it imports, by name.
  peers?: string[];
};

export const stem = (pkg: string) => pkg.replace(/^@/, '').replace(/\W/g, '_');

/**
 * A native v5 build: `./x` imports everything the remote ships, its own chunk, and lazily `lazy-x.js`. Unless
 * `bareChunks` names it in `chunkImports`, that file is listed nowhere but `integrity`, and it imports every
 * package's chunk, which only the package's record lists.
 */
export function build(
  name: string,
  deps: Record<string, Dep>,
  { bareChunks = false, deploy = '' }: { bareChunks?: boolean; deploy?: string } = {}
): Build {
  const scopeUrl = `http://${name}/${deploy}`;
  const chunkImports: Record<string, string> = {};
  const chunk = (file: string) => {
    if (!bareChunks) return `./${file}`;
    const specifier = `@build-chunk/${file.replace('.js', '')}`;
    chunkImports[specifier] = file;
    return specifier;
  };
  const files: Record<string, string[]> = {};
  const shared = Object.entries(deps).map(([pkg, dep]): DenseSharedInfo => {
    const own = chunk(`chunk-${stem(pkg)}.js`);
    const entries: Record<string, string> = { [pkg]: `${stem(pkg)}.js` };
    for (const sub of dep.subs ?? []) entries[`${pkg}/${sub}`] = `${stem(pkg)}_${sub}.js`;
    for (const file of Object.values(entries)) files[file] = [own, ...(dep.peers ?? [])];
    files[`chunk-${stem(pkg)}.js`] = dep.peers ?? [];
    return {
      packageName: pkg,
      version: dep.version,
      requiredVersion: dep.range ?? `^${dep.version}`,
      singleton: dep.singleton ?? true,
      strictVersion: dep.strict ?? false,
      ...(dep.shareScope ? { shareScope: dep.shareScope } : {}),
      ...(dep.pool ? { pool: dep.pool } : {}),
      ...(dep.preload ? { preload: dep.preload } : {}),
      entries,
      eagerChunks: [`chunk-${stem(pkg)}.js`],
    };
  });
  files['x.js'] = [
    ...shared.flatMap(s => Object.keys(s.entries)),
    chunk('chunk-x.js'),
    chunk('lazy-x.js'),
  ];
  files['chunk-x.js'] = [];
  files['lazy-x.js'] = shared.flatMap(s => s.eagerChunks!.map(chunk));

  const url = `${scopeUrl}remoteEntry.json`;
  return {
    scopeUrl,
    imports: new Map(Object.entries(files).map(([file, imports]) => [scopeUrl + file, imports])),
    entry: {
      $version: 'v5',
      name,
      url,
      remoteEntryUrl: url,
      exposes: [{ key: './x', outFileName: 'x.js', eagerChunks: ['chunk-x.js'] }],
      shared,
      ...(bareChunks ? { chunkImports } : {}),
      // Names its URL, so a row with another remote's hash shows.
      integrity: Object.fromEntries(
        Object.keys(files).map(file => [file, `sha384-${scopeUrl}${file}`])
      ),
    } as Build['entry'],
  };
}

export const mappedIn = (map: ImportMap): Url[] => [
  ...Object.values(map.imports),
  ...Object.values(map.scopes ?? {}).flatMap(scope => Object.values(scope)),
];

// Every map key a browser already holds wins over a later map's.
const merge = (maps: ImportMap[]) => {
  const merged = { imports: {}, scopes: {}, integrity: {} } as Required<ImportMap>;
  for (const map of maps) {
    merged.imports = { ...map.imports, ...merged.imports };
    merged.integrity = { ...map.integrity, ...merged.integrity };
    for (const [scope, imports] of Object.entries(map.scopes ?? {}))
      merged.scopes[scope] = { ...imports, ...merged.scopes[scope] };
  }
  return merged;
};

type PageOptions = {
  host?: Build;
  strict?: boolean;
  // Pass an earlier page's to open the next one over what it stored.
  storageNamespace?: string;
  // Builds the page may load at runtime.
  later?: Build[];
};

let namespaces = 0;

export async function openPage(
  remotes: Build[],
  {
    host,
    strict = false,
    later = [],
    storageNamespace = `integrity-${namespaces++}`,
  }: PageOptions = {}
) {
  const builds = [...remotes, ...(host ? [host] : []), ...later];
  vi.stubGlobal('fetch', async (url: unknown) => {
    const found = builds.find(b => b.entry.url === String(url));
    if (!found) throw new Error(`No remoteEntry for ${url}`);
    const { remoteEntryUrl: _, ...document } = structuredClone(found.entry);
    return { ok: true, status: 200, json: async () => document } as Response;
  });
  const maps: ImportMap[] = [];
  const preloads: Url[] = [];
  const quiet = () => {};
  const fed = await initFederation(
    Object.fromEntries(remotes.map(b => [b.entry.name, b.entry.url])),
    {
      storage: globalThisStorageEntry,
      storageNamespace,
      logger: { debug: quiet, warn: quiet, error: quiet },
      strict: { strictExternalCompatibility: strict },
      setImportMapFn: async map => (maps.push(structuredClone(map)), map),
      preloadModulesFn: urls => void preloads.push(...urls),
      loadModuleFn: async () => ({}),
      ...(host ? { hostRemoteEntry: { name: host.entry.name, url: host.entry.url } } : {}),
    }
  );

  // Everything the page can fetch as a script: what `imports` names (any code may import that), the preloads and
  // what the host's own code imports, then each file's imports from its own URL.
  const fetched = (): Set<Url> => {
    const resolve = resolverOf(merge(maps));
    const graph = new Map(builds.flatMap(b => [...b.imports]));
    const reached = new Set<Url>([
      ...maps.flatMap(map => Object.values(map.imports)),
      ...preloads,
      ...(host?.entry.shared ?? []).flatMap(s =>
        Object.keys(s.entries).map(specifier => resolve(specifier, `${host!.scopeUrl}main.js`)!.url)
      ),
    ]);
    for (const url of reached)
      for (const specifier of graph.get(url) ?? []) {
        const hit = resolve(specifier, url);
        if (!hit) throw new Error(`'${specifier}' does not resolve from ${url}`);
        reached.add(hit.url);
      }
    return reached;
  };

  const rows = (): Record<Url, string> => merge(maps).integrity;

  return {
    maps,
    preloads,
    storageNamespace,
    rows,
    load: (build: Build) => fed.initRemoteEntry(build.entry.url, build.entry.name),
    // What an Integrity-Policy blocks: a script without a row, or with a hash that isn't its own.
    blocked: (): Url[] => {
      const held = rows();
      return [...fetched()].filter(url => held[url] !== `sha384-${url}`).sort();
    },
    // Rows for the entries of a copy no map serves any entry of.
    needless: (): Url[] => {
      const mapped = new Set(maps.flatMap(mappedIn));
      const held = rows();
      return builds
        .flatMap(b =>
          b.entry.shared.map(s => Object.values(s.entries).map(file => b.scopeUrl + file))
        )
        .filter(copy => !copy.some(url => mapped.has(url)))
        .flatMap(copy => copy.filter(url => url in held));
    },
  };
}
