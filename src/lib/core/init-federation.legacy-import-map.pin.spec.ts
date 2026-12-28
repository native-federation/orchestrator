import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ImportMap } from 'lib/core/1.domain';
import { initFederation } from 'lib/core/init-federation';
import { globalThisStorageEntry } from 'lib/core/4.config/storage/global-this.storage';
import { convertV4RemoteEntry } from 'lib/v4/convert-v4-remote-entry';

/**
 * Pins the import map and preloads the 4.x runtime produced for every v4 remoteEntry shape: flat externals
 * with flat or dense chunking (mfe1, mfe2), dense (mfe3..mfe11), and the 4.10 additions (`exposes[].chunks`,
 * `preload`, `integrity`) in the synthetic `legacy/v410` entry. The goldens were recorded on 4.x; the same
 * entries now reach the v5 runtime through `convertV4RemoteEntry`. A change to a golden is a change to what a
 * host built against 4.x gets, so each one must cite a `LEGACY_DIFFS` row.
 *
 * Keys are sorted at every level and preload lists are sorted: neither order means anything to the browser,
 * so a golden only changes when a mapping, scope, integrity value or preloaded URL does.
 *
 * What each row reaches that no other does:
 * - mixed: every fixture on one page, so the most skipped, scoped and served copies;
 * - pooled: two named scopes, one whose share provider owns no subpool (`team`) and one whose subpool owner is
 *   dense-chunked (`team-b`);
 * - dynamic: the `initRemoteEntry` path, which no init row reaches;
 * - preload: the bundle chunks of an eager `preload: true` record, preloaded only when its build serves.
 *
 * The warm rows load `mixed`, `pooled`, `preload` and `strict` (copies in the `strict` share scope) a second time over
 * the first page's storage: what the first page stored must rebuild its map and preloads without a fetch.
 */
const FIXTURES = resolve(__dirname, '../../../e2e/fixtures');

/**
 * Every way the v5 runtime over converted entries may differ from the 4.x goldens, with its cause and the
 * rows it added to the goldens. All of them only add: no import, scope row, hash or preload of 4.x changed.
 */
type LegacyDiff = {
  cause: string;
  change: string;
  goldenRows: number;
  pinnedBy: [file: string, title: string][];
};

const LEGACY_DIFFS: LegacyDiff[] = [
  {
    // 57 in `mixed`, 28 in `dynamic`, 30 in `pooled`.
    cause: 'chunk rows per remote',
    change:
      'every chunk a remote lists by a bare name is mapped in its own scope, where 4.x mapped those of the ' +
      'files it served; among them the `exposes[].chunks` of a 4.10 flat-chunking build, which 4.x only ' +
      'preloaded, and the chunks of a skipped shareScope copy the non-strict fallback serves',
    goldenRows: 115,
    pinnedBy: [
      [
        'core/2.app/steps/generate-import-map.chunks.spec.ts',
        'should map the chunks of a remote whose copy another one serves',
      ],
      [
        'core/2.app/steps/convert-to-import-map.spec.ts',
        "should map the remote's chunks whatever happens to its externals",
      ],
      [
        'v4/convert-v4-remote-entry.spec.ts',
        "keeps a 4.10 flat-chunking module's `exposes[].chunks` beside the pseudo-externals",
      ],
    ],
  },
  {
    // `v410` is the one fixture with hashes: 24 of its files had none in `dynamic`. In `mixed` 5 of those do now; the
    // other 19 belong to builds that page doesn't use.
    cause: 'the whole integrity map',
    change:
      'every file a remote hashed gets an integrity row, except those of an unused build at init, where 4.x ' +
      'hashed only the mapped ones',
    goldenRows: 29,
    pinnedBy: [
      ['core/2.app/steps/generate-import-map.integrity.spec.ts', 'the hash of a file nothing maps'],
      [
        'core/2.app/steps/convert-to-import-map.integrity.spec.ts',
        'the hash of a file nothing maps',
      ],
    ],
  },
  {
    // All in `dynamic`.
    cause: 'own rows for what a runtime load opened',
    change:
      'a remote loaded at runtime maps in its own scope what it adds to `imports`, and what an earlier load ' +
      'added, since a browser drops a later `imports` row of a name it already resolved',
    goldenRows: 13,
    pinnedBy: [
      [
        'core/2.app/steps/convert-to-import-map.spec.ts',
        'should add globally shared externals with no shareScope',
      ],
      [
        'core/2.app/steps/convert-to-import-map.spec.ts',
        'should map what an earlier load opened, and only that, for a remote that follows it',
      ],
    ],
  },
];

type Entry = { name: string; shared: object[]; exposes?: { key: string }[] };

const read = (path: string): Entry => JSON.parse(readFileSync(resolve(FIXTURES, path), 'utf8'));

// A renamed copy of a fixture with every record moved to a named share scope.
const copy = (fixture: string, shareScope: string, name: string): Entry => {
  const entry = read(`${fixture}.remoteEntry.json`);
  return { ...entry, name, shared: entry.shared.map(s => ({ ...s, shareScope })) };
};

const MFES = Array.from({ length: 11 }, (_, i) => `mfe${i + 1}`);

const INPUTS: Record<string, () => Entry> = {
  ...Object.fromEntries(MFES.map(k => [k, () => read(`${k}.remoteEntry.json`)])),
  v410: () => read('legacy/v410.remoteEntry.json'),
  't-mfe1': () => copy('mfe1', 'team', 'team/t-mfe1'),
  't-mfe3': () => copy('mfe3', 'team', 'team/t-mfe3'),
  't-mfe4': () => copy('mfe4', 'team', 'team/t-mfe4'),
  't-mfe8': () => copy('mfe8', 'team', 'team/t-mfe8'),
  'b-mfe3': () => copy('mfe3', 'team-b', 'team/b-mfe3'),
  'b-mfe4': () => copy('mfe4', 'team-b', 'team/b-mfe4'),
  'b-mfe8': () => copy('mfe8', 'team-b', 'team/b-mfe8'),
  'b-mfe8b': () => copy('mfe8', 'team-b', 'team/b-mfe8b'),
  's-mfe1': () => copy('mfe1', 'strict', 'team/s-mfe1'),
  's-mfe3': () => copy('mfe3', 'strict', 'team/s-mfe3'),
  's-v410': () => copy('legacy/v410', 'strict', 'team/s-v410'),
};

const url = (key: string) => `http://${key}/remoteEntry.json`;

const sortDeep = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortDeep)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map(k => [k, sortDeep((value as Record<string, unknown>)[k])])
        )
      : value;

// Eager preloads are sent once the map is added, which init does not wait for.
const settle = () => new Promise(r => setTimeout(r));

let namespace = 0;
let fetches = 0;

async function pin(
  keys: string[],
  dynamic: string[],
  storageNamespace = `nf-legacy-pin-${namespace++}`
) {
  const entries = new Map([...keys, ...dynamic].map(k => [url(k), INPUTS[k]!()]));
  vi.stubGlobal('fetch', (u: string) => {
    fetches++;
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(structuredClone(entries.get(u))),
    });
  });

  const maps: ImportMap[] = [];
  const preloaded: string[][] = [];
  const fed = await initFederation(
    Object.fromEntries(keys.map(k => [entries.get(url(k))!.name, url(k)])),
    {
      storage: globalThisStorageEntry,
      storageNamespace,
      logger: { debug: () => {}, warn: () => {}, error: () => {} },
      setImportMapFn: async map => {
        maps.push(structuredClone(map));
        return map;
      },
      preloadModulesFn: urls => {
        preloaded.push([...urls]);
      },
      loadModuleFn: async () => ({}),
      convertLegacyRemoteEntryFn: convertV4RemoteEntry,
    }
  );
  for (const k of dynamic) {
    await fed.initRemoteEntry(url(k), entries.get(url(k))!.name);
  }
  await settle();
  const eager = preloaded.splice(0).flat().sort();

  // Module preloads happen only on demand, so every exposed module is asked for once.
  const modules: Record<string, string[]> = {};
  for (const { name, exposes = [] } of entries.values()) {
    for (const { key } of exposes) {
      fed.preloadRemoteModule(name, key);
      modules[`${name} ${key}`] = preloaded.splice(0).flat().sort();
    }
  }

  const pinned = {
    maps: maps.map(({ imports, scopes = {}, integrity = {} }) => ({ imports, scopes, integrity })),
    preloads: { eager, modules },
  };
  return JSON.stringify(sortDeep(pinned), null, 2) + '\n';
}

const POOLED = [
  'mfe3',
  't-mfe1',
  't-mfe3',
  't-mfe4',
  't-mfe8',
  'b-mfe3',
  'b-mfe4',
  'b-mfe8',
  'b-mfe8b',
];

describe('initFederation (legacy import map pin)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(LEGACY_DIFFS)('$cause adds $goldenRows golden rows and names its pins', diff => {
    for (const [file, title] of diff.pinnedBy)
      expect(readFileSync(resolve(__dirname, '..', file), 'utf8')).toContain(title);
  });

  it.each([
    ['mixed', [...MFES, 'v410'], []],
    ['pooled', POOLED, []],
    ['dynamic', ['mfe3'], ['v410', 'mfe2', 'mfe10', 'mfe1', 't-mfe1', 't-mfe3', 't-mfe8', 'mfe6']],
    ['preload', ['v410'], []],
  ])('%s', async (row, keys, dynamic) => {
    await expect(await pin(keys, dynamic)).toMatchFileSnapshot(
      resolve(FIXTURES, 'legacy', `${row}.importmap.json`)
    );
  });

  it.each([
    ['mixed', [...MFES, 'v410']],
    ['pooled', POOLED],
    ['preload', ['v410']],
    ['strict', ['mfe3', 's-mfe1', 's-mfe3', 's-v410']],
  ])('%s: a warm page fetches nothing and builds what the cold one did', async (_, keys) => {
    const storageNamespace = `nf-legacy-warm-${namespace++}`;
    const cold = await pin(keys, [], storageNamespace);
    fetches = 0;

    const warm = await pin(keys, [], storageNamespace);

    expect(fetches).toBe(0);
    expect(warm).toBe(cold);
  });
});
