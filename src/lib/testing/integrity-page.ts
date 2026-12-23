import type { DenseSharedInfo, ImportMap, RemoteEntry } from 'lib/core/1.domain';
import { initFederation } from 'lib/core/init-federation';
import { globalThisStorageEntry } from 'lib/core/4.config/storage';
import { emittedUrls } from 'lib/testing/pooling/no-tear';

const at = (entry: RemoteEntry, file: string) => new URL(file, entry.url).href;
const hashOf = (url: string) => `sha384-${url}`;

const filesOf = (e: RemoteEntry) => [
  ...e.exposes.flatMap(x => [x.outFileName, ...(x.eagerChunks ?? [])]),
  ...e.shared.flatMap(s => [...Object.values(s.entries), ...(s.eagerChunks ?? [])]),
  ...Object.values(e.chunkImports ?? {}),
  'lazy.js', // Listed nowhere but `integrity`, as a relative lazy chunk is.
];

/** A build that hashes every file it ships; each hash names its URL, so another remote's hash shows. */
export const hashed = (e: RemoteEntry): RemoteEntry => ({
  ...e,
  integrity: Object.fromEntries(filesOf(e).map(file => [file, hashOf(at(e, file))])),
});

/** The rows `map` must hold for `entries`: every file, but no entry of a copy it serves no entry of. */
export function rowsFor(map: ImportMap, entries: RemoteEntry[]): Record<string, string> {
  const mapped = emittedUrls(map);
  const rows: Record<string, string> = {};
  for (const e of entries) {
    const copies = e.shared.map(s => Object.values(s.entries).map(file => at(e, file)));
    const kept = new Set(copies.filter(copy => copy.some(url => mapped.has(url))).flat());
    const dropped = new Set(copies.flat().filter(url => !kept.has(url) && !mapped.has(url)));
    for (const url of filesOf(e).map(file => at(e, file)))
      if (!dropped.has(url)) rows[url] = hashOf(url);
  }
  return rows;
}

export type Dep = Partial<DenseSharedInfo> & { version: string; subs?: string[] };

export function build(name: string, deps: Record<string, Dep>, deploy = ''): RemoteEntry {
  const url = `http://${name}/${deploy}remoteEntry.json`;
  return hashed({
    $version: 'v5',
    name,
    url,
    remoteEntryUrl: url,
    exposes: [{ key: './x', outFileName: 'x.js', eagerChunks: ['chunk-x.js'] }],
    shared: Object.entries(deps).map(([pkg, { subs = [], ...dep }]) => ({
      packageName: pkg,
      singleton: true,
      strictVersion: false,
      requiredVersion: `^${dep.version}`,
      entries: Object.fromEntries(
        [pkg, ...subs.map(sub => `${pkg}/${sub}`)].map(s => [s, `${s.replace(/\W/g, '_')}.js`])
      ),
      eagerChunks: [`chunk-${pkg}.js`],
      ...dep,
    })),
  } as RemoteEntry);
}

type PageOptions = {
  host?: RemoteEntry;
  /** Remotes the page may load at runtime. */
  later?: RemoteEntry[];
  /** An earlier page's, to open the next one over what it stored. */
  storageNamespace?: string;
};

let namespaces = 0;

/** Every map the page gets is checked against `rowsFor`. */
export async function openPage(
  remotes: RemoteEntry[],
  { host, later = [], storageNamespace = `integrity-${namespaces++}` }: PageOptions = {}
) {
  const atInit = host ? [...remotes, host] : remotes;
  vi.stubGlobal('fetch', async (url: unknown) => {
    const { remoteEntryUrl: _, ...document } = [...atInit, ...later].find(e => e.url === url)!;
    return { ok: true, json: async () => structuredClone(document) } as Response;
  });
  const maps: ImportMap[] = [];
  const fed = await initFederation(Object.fromEntries(remotes.map(e => [e.name, e.url])), {
    storage: globalThisStorageEntry,
    storageNamespace,
    setImportMapFn: async map => (maps.push(structuredClone(map)), map),
    ...(host ? { hostRemoteEntry: { name: host.name, url: host.url } } : {}),
  });
  expect(maps[0]!.integrity).toEqual(rowsFor(maps[0]!, atInit));
  return {
    maps,
    storageNamespace,
    async load(entry: RemoteEntry) {
      await fed.initRemoteEntry(entry.url, entry.name);
      expect(maps.at(-1)!.integrity).toEqual(rowsFor(maps.at(-1)!, [entry]));
      return maps.at(-1)!;
    },
  };
}
