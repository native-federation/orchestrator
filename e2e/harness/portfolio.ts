import { mockSharedInfo } from 'lib/testing/domain/remote-entry/shared-info.mock';
import { mockExposedModule } from 'lib/testing/domain/remote-entry/exposes-info.mock';
import type { DenseSharedInfo, RemoteEntry } from 'lib/core/1.domain';
import { eagerRows, withBareChunks as bareChunks } from 'lib/testing/chunk-specifiers';
import { convertV4RemoteEntry } from 'lib/v4/convert-v4-remote-entry';
import mfe1 from '../fixtures/mfe1.remoteEntry.json';
import mfe2 from '../fixtures/mfe2.remoteEntry.json';
import mfe3 from '../fixtures/mfe3.remoteEntry.json';
import mfe4 from '../fixtures/mfe4.remoteEntry.json';
import mfe5 from '../fixtures/mfe5.remoteEntry.json';
import mfe6 from '../fixtures/mfe6.remoteEntry.json';
import mfe7 from '../fixtures/mfe7.remoteEntry.json';
import mfe8 from '../fixtures/mfe8.remoteEntry.json';
import mfe9 from '../fixtures/mfe9.remoteEntry.json';
import mfe10 from '../fixtures/mfe10.remoteEntry.json';
import mfe11 from '../fixtures/mfe11.remoteEntry.json';
import v410 from '../fixtures/legacy/v410.remoteEntry.json';

/**
 * The declaration layer: everything a test says about the *input* — which remotes exist, and what
 * each one's `remoteEntry.json` declares. `server.ts` turns these into files a browser can fetch.
 */

/**
 * Origins the specs use. Every one resolves to the local server (see `startServer` in server.ts).
 *
 * Deliberately anonymous and numbered in the order a portfolio declares them: nothing about a remote —
 * which framework line it is on, whether it is the one that islands — may be read off its name. Each
 * spec says that in a comment above the portfolio instead.
 */
export const SCOPE = {
  host: 'http://host.service/',
  mfe1: 'http://mfe1/',
  mfe2: 'http://mfe2/',
  mfe3: 'http://mfe3/',
  mfe4: 'http://mfe4/',
  mfe5: 'http://mfe5/',
} as const;

/** The name `hostRemoteEntry` assigns, so host fixtures match what the flow renames them to. */
export const HOST_NAME = '__NF-HOST__';

/** The exposed module every synthetic remote carries; `loadRemoteModule(name, EXPOSED)` loads it. */
export const EXPOSED = './comp';

/**
 * Chunks a remote's exposed modules import lazily, kept under a symbol like `PEERS`: a remote entry does not
 * list them, except by name when the build imports its chunks by bare names.
 */
const LAZY = Symbol('lazy chunks');

/** The exposed modules of `entry` importing chunks of their own: `eager` ones statically, `lazy` ones on demand. */
export const withExposedChunks = (
  entry: RemoteEntry,
  eager: string[],
  lazy: string[] = []
): RemoteEntry =>
  Object.assign(
    {
      ...entry,
      chunks: {
        ...entry.chunks,
        exposed: {
          exposes: Object.fromEntries(entry.exposes.map(e => [e.key, [...eager].sort()])),
        },
      },
    },
    { [LAZY]: lazy }
  );

export const lazyChunksOf = (entry: RemoteEntry): string[] =>
  (entry as RemoteEntry & { [LAZY]?: string[] })[LAZY] ?? [];

/**
 * The same build with `chunkFiles.relative: false`. The prefix is no v4 build's, so a page fails if the
 * orchestrator ever derives the name instead of reading it.
 */
export const withBareChunks = (entry: RemoteEntry): RemoteEntry =>
  bareChunks(entry, '@e2e-chunk', [...entry.shared.flatMap(chunksOf), ...lazyChunksOf(entry)]);

export type DepOptions = {
  /** Declared `requiredVersion`; defaults to caret-on-its-own-version. */
  req?: string;
  /** `strictVersion`, default true — false means "accept whatever is shared". */
  strict?: boolean;
  /** `singleton`, default true — false means the external is scoped per remote, never shared. */
  singleton?: boolean;
  /** Explicit `pool` label; joins this external to a family without the harness scope labels. */
  pool?: string;
  shareScope?: string;
  /** Extra entrypoints of the same package, e.g. `['/http']` for `@angular/common/http`. */
  entrypoints?: string[];
  /** Chunk files this external's code statically imports; its remoteEntry lists them only with `preload`. */
  chunks?: string[];
  /**
   * Specifiers this external's own code imports, e.g. `router` declaring `['@angular/core']`. The
   * compiled file really imports them, so what they bind to is decided by the *provider's* scope, not
   * the consumer's — the second hop a torn subpool breaks. See `peersOf`.
   */
  peers?: string[];
};

/**
 * Peer specifiers per shared external, kept under a symbol: a served `remoteEntry.json` never declares
 * peer edges — they exist only in the compiled file — and `JSON.stringify` ignores symbol keys, so the
 * harness knows them without the orchestrator seeing them.
 */
const PEERS = Symbol('peers');

/** The chunks a shared external's files import, kept under a symbol like `PEERS`: core lists them only for `preload`. */
const CHUNKS = Symbol('chunks');

export const chunksOf = (shared: DenseSharedInfo): string[] =>
  (shared as DenseSharedInfo & { [CHUNKS]?: string[] })[CHUNKS] ?? [];

/**
 * One shared dependency of a remote. Singleton by default, which is what a framework package is and
 * what makes an external shareable rather than scoped.
 */
export const dep = (pkg: string, version: string, o: DepOptions = {}): DenseSharedInfo => {
  const entries = Object.fromEntries(
    [pkg, ...(o.entrypoints ?? []).map(e => `${pkg}${e}`)].map(name => [
      name,
      // As core writes every file: a relative chunk import only works from the folder the chunk is in.
      o.chunks?.length ? `${name.replace(/[@/]/g, '_')}.js` : `${name}.js`,
    ])
  );
  const shared = mockSharedInfo(pkg, {
    singleton: o.singleton ?? true,
    strictVersion: o.strict ?? true,
    requiredVersion: o.req ?? `^${version}`,
    version,
    pool: o.pool,
    shareScope: o.shareScope,
    entries,
  });
  if (o.chunks?.length) Object.assign(shared, { [CHUNKS]: [...o.chunks].sort() });
  return o.peers?.length ? Object.assign(shared, { [PEERS]: o.peers }) : shared;
};

export const remote = (name: string, scopeUrl: string, shared: DenseSharedInfo[]): RemoteEntry => {
  // A bare specifier survives bundling only because it was externalized, and anything externalized is in
  // the remote entry — so a build importing a peer the entry does not declare models a state no real
  // remote can reach, and any tearing it shows is the harness's rather than the rule's.
  const declared = new Set(shared.flatMap(entry => Object.keys(entry.entries)));
  for (const entry of shared)
    for (const peer of peersOf(entry))
      if (!declared.has(peer))
        throw new Error(
          `${name} declares no '${peer}', so '${entry.packageName}' cannot import it as a peer. ` +
            `See docs/version-resolver.md §"How pooling resolves".`
        );

  return {
    $version: 'v5',
    name,
    url: `${scopeUrl}remoteEntry.json`,
    remoteEntryUrl: `${scopeUrl}remoteEntry.json`,
    exposes: [mockExposedModule(EXPOSED, 'comp.js')],
    shared,
    chunks: eagerRows(
      Object.fromEntries(shared.filter(s => s.preload).map(s => [s.packageName, chunksOf(s)]))
    ),
  } as RemoteEntry;
};

const FIXTURES = {
  mfe1,
  mfe2,
  mfe3,
  mfe4,
  mfe5,
  mfe6,
  mfe7,
  mfe8,
  mfe9,
  mfe10,
  mfe11,
  v410,
} as const;

export type FixtureName = keyof typeof FIXTURES;

/** `mfe1`–`mfe7` are the anonymized production entries; `mfe8`–`mfe11` are synthetic. See fixtures/README.md. */
export const CAPTURED_SEVEN: FixtureName[] = [
  'mfe1',
  'mfe2',
  'mfe3',
  'mfe4',
  'mfe5',
  'mfe6',
  'mfe7',
];

/**
 * Flat-chunking pseudo-externals of a converted fixture, kept under a symbol like `PEERS`: after conversion
 * they are `singleton: false` records like any scoped external, but their files are chunks a build
 * imports, not packages an exposed module imports.
 */
const CHUNK_RECORD = Symbol('chunk record');

// Parsed JSON, of which the converter's signature names only `$version`.
type Legacy = Parameters<typeof convertV4RemoteEntry>[0];

// The converter's own name for a v4 chunk file, read off a probe so the harness assumes no prefix.
const v4ChunkName = (file: string): string | undefined => {
  const probe = {
    name: 'probe',
    shared: [],
    exposes: [{ key: './probe', outFileName: 'probe.js' }],
    chunks: { 'mapping-or-exposed': [file] },
  };
  return Object.keys(convertV4RemoteEntry(probe as Legacy).chunkImports ?? {})[0];
};

const isV4ChunkRecord = (shared: DenseSharedInfo): boolean => {
  const entries = Object.entries(shared.entries);
  return (
    entries.length === 1 &&
    entries[0]![0] === shared.packageName &&
    v4ChunkName(entries[0]![1]) === shared.packageName
  );
};

/**
 * A recorded `remoteEntry.json` from `e2e/fixtures`, served from `http://<name>/`. The fixtures keep the
 * core 4.x shape they were recorded in; the page is served what `convertV4RemoteEntry` makes of it.
 */
export const fixture = (name: FixtureName): RemoteEntry => {
  const converted = convertV4RemoteEntry(FIXTURES[name] as Legacy);
  return {
    ...converted,
    url: `http://${name}/remoteEntry.json`,
    remoteEntryUrl: `http://${name}/remoteEntry.json`,
    shared: converted.shared.map(s => (isV4ChunkRecord(s) ? { ...s, [CHUNK_RECORD]: true } : s)),
  };
};

/** The document the server sends for an entry instead of the entry itself, kept under a symbol like `PEERS`. */
const RECORDED = Symbol('recorded');

/**
 * `fixture`, but served in the core 4.x shape it was recorded in, so the page's `convertLegacyRemoteEntryFn`
 * converts it. Its files are still generated from what `convertV4RemoteEntry` makes of it.
 */
export const recorded = (name: FixtureName): RemoteEntry =>
  Object.assign(fixture(name), { [RECORDED]: FIXTURES[name] as object });

export const recordedDocumentOf = (entry: RemoteEntry): Record<string, unknown> | undefined =>
  (entry as RemoteEntry & { [RECORDED]?: Record<string, unknown> })[RECORDED];

export const isV4ChunkPseudoExternal = (shared: DenseSharedInfo): boolean =>
  (shared as DenseSharedInfo & { [CHUNK_RECORD]?: true })[CHUNK_RECORD] === true;

/** Specifiers a shared external's compiled code imports; empty unless `dep` declared `peers`. */
export const peersOf = (shared: DenseSharedInfo): string[] =>
  (shared as DenseSharedInfo & { [PEERS]?: string[] })[PEERS] ?? [];
