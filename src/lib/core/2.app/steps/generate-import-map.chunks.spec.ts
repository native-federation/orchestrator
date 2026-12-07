import { ForGeneratingImportMap } from '../driver-ports/init/for-generating-import-map';
import { createGenerateImportMap } from './generate-import-map';
import { LoggingConfig } from '../config/log.contract';
import { ModeConfig } from '../config/mode.contract';
import { Optional } from 'lib/utils/optional';
import {
  GLOBAL_SCOPE,
  type ChunkMap,
  type ImportMap,
  type RemoteInfo,
  type shareScope,
} from 'lib/core/1.domain';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import { mockRemoteInfo } from 'lib/testing/domain/remote-info/remote-info.mock';
import { mockExternal_A, mockExternal_B } from 'lib/testing/domain/externals/external.mock';
import { mockVersion_A, mockVersion_B } from 'lib/testing/domain/externals/version.mock';
import {
  mockScopeUrl_HOST,
  mockScopeUrl_MFE1,
  mockScopeUrl_MFE2,
  mockScopeUrl_MFE3,
} from 'lib/testing/domain/scope-url.mock';

/**
 * Owner chunks at every place the map serves a build's files. Each owner's map follows one rule: an `initial`
 * row and a lazy row, keys under a custom prefix (not core's default) that the file name does not give, and
 * the hashes only in the owner's own integrity. So a site that reads the consumer instead of the owner, or
 * maps only `initial` rows, or derives keys from files, maps something else than the owner's rows below.
 */
type Remote = 'team/host' | 'team/mfe1' | 'team/mfe2' | 'team/mfe3';
const SCOPE: Record<Remote, (o?: { file?: string }) => string> = {
  'team/host': mockScopeUrl_HOST,
  'team/mfe1': mockScopeUrl_MFE1,
  'team/mfe2': mockScopeUrl_MFE2,
  'team/mfe3': mockScopeUrl_MFE3,
};
const PREFIX = '@test-chunk/';
const short = (remote: Remote) => remote.split('/')[1]!;

const chunksOf = (remote: Remote): ChunkMap => ({
  [`${PREFIX}${short(remote)}-shell`]: { file: `chunk-${short(remote)}-Q7.js`, initial: true },
  [`${PREFIX}${short(remote)}-route`]: { file: `chunk-${short(remote)}-ZK.js` },
});
const hashOf = (file: string) => `sha384-${file}`;

const rowsOf = (remote: Remote) =>
  Object.fromEntries(
    Object.entries(chunksOf(remote)).map(([key, { file }]) => [key, SCOPE[remote]({ file })])
  );
const integrityOf = (remote: Remote) =>
  Object.fromEntries(
    Object.values(chunksOf(remote)).map(({ file }) => [SCOPE[remote]({ file }), hashOf(file)])
  );

// The chunk rows of the map, per scope, leaving out the externals' own mappings.
const chunkScopes = (map: ImportMap) =>
  Object.fromEntries(
    Object.entries(map.scopes ?? {})
      .map(([scope, rows]) => [
        scope,
        Object.fromEntries(Object.entries(rows).filter(([key]) => key.startsWith(PREFIX))),
      ])
      .filter(([, rows]) => Object.keys(rows as object).length > 0)
  );
const chunkIntegrity = (map: ImportMap) =>
  Object.fromEntries(
    Object.entries(map.integrity ?? {}).filter(([url]) => url.includes('/chunk-'))
  );

const expectOwners = (map: ImportMap, owners: Remote[]) => {
  expect(chunkScopes(map)).toEqual(
    Object.fromEntries(owners.map(owner => [SCOPE[owner](), rowsOf(owner)]))
  );
  expect(chunkIntegrity(map)).toEqual(Object.assign({}, ...owners.map(integrityOf)));
  for (const key of Object.keys(map.imports)) expect(key.startsWith(PREFIX)).toBe(false);
};

describe('createGenerateImportMap (chunk-imports)', () => {
  let generateImportMap: ForGeneratingImportMap;
  let adapters: Parameters<typeof createGenerateImportMap>[1];
  let config: LoggingConfig & ModeConfig;

  const remoteInfo = (remote: Remote): RemoteInfo => ({
    ...mockRemoteInfo(SCOPE[remote]()),
    integrity: Object.fromEntries(
      Object.values(chunksOf(remote)).map(({ file }) => [file, hashOf(file)])
    ),
  });

  const sharedInGlobal = (externals: shareScope) => {
    adapters.sharedExternalsRepo.getFromScope = vi.fn((scope?: string) =>
      !scope || scope === GLOBAL_SCOPE ? externals : {}
    );
  };
  const sharedInNamed = (externals: shareScope) => {
    adapters.sharedExternalsRepo.getScopes = vi.fn(({ includeGlobal } = { includeGlobal: true }) =>
      includeGlobal ? [GLOBAL_SCOPE, 'custom-scope'] : ['custom-scope']
    );
    adapters.sharedExternalsRepo.getFromScope = vi.fn((scope?: string) =>
      scope === 'custom-scope' ? externals : {}
    );
  };

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();

    adapters.remoteInfoRepo.getAll = vi.fn(() => ({}));
    adapters.scopedExternalsRepo.getAll = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getScopes = vi.fn(() => []);
    adapters.remoteInfoRepo.tryGet = vi.fn(remote =>
      remote in SCOPE ? Optional.of(remoteInfo(remote as Remote)) : Optional.empty<RemoteInfo>()
    );

    generateImportMap = createGenerateImportMap(config, adapters);
  });

  it('should not add chunk imports when no copy owns chunks', async () => {
    sharedInGlobal({
      'dep-a': mockExternal_A({
        versions: [mockVersion_A.v2_1_1({ action: 'share', remotes: ['team/mfe1'] })],
      }),
    });

    const actual = await generateImportMap();

    expect(actual.scopes).toBeUndefined();
  });

  describe('every serving site maps the owner', () => {
    it("a scoped external's chunks", async () => {
      adapters.scopedExternalsRepo.getAll = vi.fn(() => ({
        'team/mfe1': {
          'dep-a': {
            tag: '1.0.0',
            chunks: chunksOf('team/mfe1'),
            entries: { 'dep-a': 'dep-a.js' },
          },
        },
      }));

      expectOwners(await generateImportMap(), ['team/mfe1']);
    });

    // mfe2 consumes mfe1's copy: the map runs mfe1's files, so only mfe1's chunks.
    it("a shareScope provider's chunks", async () => {
      sharedInNamed({
        'dep-a': mockExternal_A({
          versions: [
            mockVersion_A.v2_1_2({
              action: 'share',
              remotes: {
                'team/mfe1': { chunks: chunksOf('team/mfe1') },
                'team/mfe2': { chunks: chunksOf('team/mfe2') },
              },
            }),
          ],
        }),
      });

      expectOwners(await generateImportMap(), ['team/mfe1']);
    });

    // mfe1 runs mfe2's build: the owner is the serving build, not the consumer whose scope maps the file.
    it.each([
      ['a shareScope', sharedInNamed],
      ['the global scope', sharedInGlobal],
    ])("a subpool's serving build's chunks, in %s", async (_name, shared) => {
      shared({
        'dep-a': mockExternal_A({
          versions: [
            mockVersion_A.v2_1_3({ action: 'share', remotes: ['team/mfe3'] }),
            mockVersion_A.v2_1_2({
              action: 'skip',
              remotes: {
                'team/mfe2': { servedBy: 'team/mfe2', chunks: chunksOf('team/mfe2') },
                'team/mfe1': { servedBy: 'team/mfe2', chunks: chunksOf('team/mfe1') },
              },
            }),
          ],
        }),
      });

      expectOwners(await generateImportMap(), ['team/mfe2']);
    });

    it("a scope row's chunks", async () => {
      sharedInGlobal({
        'dep-a': mockExternal_A({
          versions: [
            mockVersion_A.v2_1_2({
              action: 'scope',
              remotes: { 'team/mfe1': { chunks: chunksOf('team/mfe1') } },
            }),
          ],
        }),
      });

      expectOwners(await generateImportMap(), ['team/mfe1']);
    });

    // mfe2's copy is skipped, so the page never runs its files or the chunks they import.
    it("a global copy's chunks", async () => {
      sharedInGlobal({
        'dep-a': mockExternal_A({
          versions: [
            mockVersion_A.v2_1_2({
              action: 'share',
              remotes: { 'team/mfe1': { chunks: chunksOf('team/mfe1') } },
            }),
            mockVersion_A.v2_1_1({
              action: 'skip',
              remotes: { 'team/mfe2': { chunks: chunksOf('team/mfe2') } },
            }),
          ],
        }),
      });

      expectOwners(await generateImportMap(), ['team/mfe1']);
    });

    it("an exposed module's chunks", async () => {
      adapters.remoteInfoRepo.getAll = vi.fn(() => ({
        'team/mfe1': {
          ...remoteInfo('team/mfe1'),
          exposes: [{ moduleName: './comp', file: 'comp.js', chunks: chunksOf('team/mfe1') }],
        },
      }));

      expectOwners(await generateImportMap(), ['team/mfe1']);
    });
  });

  // Core names a chunk per build, so two builds may well publish one name for different files.
  it('should map a name repeated across owners under each owner', async () => {
    const common = (remote: Remote): ChunkMap => ({
      [`${PREFIX}common`]: { file: `chunk-common-${short(remote)}.js`, initial: true },
    });
    sharedInGlobal({
      'dep-a': mockExternal_A({
        versions: [
          mockVersion_A.v2_1_2({
            action: 'share',
            remotes: { 'team/mfe1': { chunks: common('team/mfe1') } },
          }),
        ],
      }),
      'dep-b': mockExternal_B({
        versions: [
          mockVersion_B.v2_1_2({
            action: 'share',
            remotes: { 'team/mfe2': { chunks: common('team/mfe2') } },
          }),
        ],
      }),
    });

    const actual = await generateImportMap();

    expect(chunkScopes(actual)).toEqual({
      [mockScopeUrl_MFE1()]: {
        [`${PREFIX}common`]: mockScopeUrl_MFE1({ file: 'chunk-common-mfe1.js' }),
      },
      [mockScopeUrl_MFE2()]: {
        [`${PREFIX}common`]: mockScopeUrl_MFE2({ file: 'chunk-common-mfe2.js' }),
      },
    });
  });

  // Both copies ship 2.1.2; one claims `dep-a`, and the other's files, chunks included, stay unrun.
  it('should not map the chunks of a copy that lost its claim', async () => {
    sharedInGlobal({
      'dep-a': mockExternal_A({
        versions: [
          mockVersion_A.v2_1_2({
            action: 'share',
            remotes: {
              'team/mfe1': { chunks: chunksOf('team/mfe1') },
              'team/mfe2': { chunks: chunksOf('team/mfe2') },
            },
          }),
        ],
      }),
    });

    const actual = await generateImportMap();

    expect(actual.imports['dep-a']).toBe(mockScopeUrl_MFE1({ file: 'dep-a.js' }));
    expectOwners(actual, ['team/mfe1']);
  });

  // Non-strict, a shareScope with no shared version scopes each skip copy onto its own files, so their chunks
  // must come along.
  it("should map the skip copy's chunks in the init shareScope fallback without an override", async () => {
    sharedInNamed({
      'dep-a': mockExternal_A({
        versions: [
          mockVersion_A.v2_1_2({
            action: 'skip',
            remotes: {
              'team/mfe1': { chunks: chunksOf('team/mfe1') },
              'team/mfe2': { chunks: chunksOf('team/mfe2') },
            },
          }),
        ],
      }),
    });

    const actual = await generateImportMap();

    expect(actual.scopes?.[mockScopeUrl_MFE2()]?.['dep-a']).toBe(
      mockScopeUrl_MFE1({ file: 'dep-a.js' })
    );
    expectOwners(actual, ['team/mfe1']);
  });
});
