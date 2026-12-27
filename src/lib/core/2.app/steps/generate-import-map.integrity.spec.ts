import { ForGeneratingImportMap } from '../driver-ports/init/for-generating-import-map';
import { DrivingContract } from '../driving-ports/driving.contract';
import { createGenerateImportMap } from './generate-import-map';
import { LoggingConfig } from '../config/log.contract';
import { ModeConfig } from '../config/mode.contract';
import { Optional } from 'lib/utils/optional';
import { RemoteInfo, type SharedExternal } from 'lib/core/1.domain';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import {
  mockRemoteInfo_MFE1,
  mockRemoteInfo_MFE2,
} from 'lib/testing/domain/remote-info/remote-info.mock';
import {
  mockExternal,
  mockExternal_A,
  mockExternal_E,
  mockExternal_F,
} from 'lib/testing/domain/externals/external.mock';
import { mockVersion, mockVersion_A } from 'lib/testing/domain/externals/version.mock';
import { mockScopeUrl_MFE1, mockScopeUrl_MFE2 } from 'lib/testing/domain/scope-url.mock';

const HASH_A = 'sha384-AAA';
const HASH_B = 'sha384-BBB';
const HASH_E = 'sha384-EEE';
const HASH_F = 'sha384-FFF';
const HASH_CHUNK = 'sha384-CHK';
const HASH_COMP_A = 'sha384-CMP-A';
const HASH_COMP_B = 'sha384-CMP-B';

describe('createGenerateImportMap (integrity)', () => {
  let generateImportMap: ForGeneratingImportMap;
  let adapters: Pick<
    DrivingContract,
    'remoteInfoRepo' | 'scopedExternalsRepo' | 'sharedExternalsRepo'
  >;
  let config: LoggingConfig & ModeConfig;

  const remoteInfoFor = (
    mfe: 'team/mfe1' | 'team/mfe2',
    integrity?: Record<string, string>
  ): RemoteInfo => {
    const base = mfe === 'team/mfe1' ? mockRemoteInfo_MFE1() : mockRemoteInfo_MFE2();
    return integrity
      ? { ...base, integrity: [{ hashes: Object.entries(integrity).flat() }] }
      : base;
  };

  const storeRemotes = (remotes: Record<string, RemoteInfo>) => {
    adapters.remoteInfoRepo.getAll = vi.fn(() => remotes);
    adapters.remoteInfoRepo.tryGet = vi.fn(name => Optional.of(remotes[name]));
  };

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();

    adapters.remoteInfoRepo.getAll = vi.fn(() => ({}));
    adapters.scopedExternalsRepo.getAll = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getScopes = vi.fn(() => []);
    adapters.remoteInfoRepo.tryGet = vi.fn(() => Optional.empty<RemoteInfo>());

    generateImportMap = createGenerateImportMap(config, adapters);
  });

  it('should omit the integrity block when no remote provides hashes', async () => {
    storeRemotes({ 'team/mfe1': remoteInfoFor('team/mfe1') });

    const actual = await generateImportMap();

    expect(actual.integrity).toBeUndefined();
  });

  it('should add integrity for exposed remote modules', async () => {
    const integrity = { 'component-a.js': HASH_COMP_A };
    storeRemotes({ 'team/mfe1': remoteInfoFor('team/mfe1', integrity) });

    const actual = await generateImportMap();

    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'component-a.js' })]: HASH_COMP_A,
    });
  });

  it('should add integrity for scoped externals', async () => {
    const integrity = { 'dep-e.js': HASH_E, 'dep-f.js': HASH_F };
    storeRemotes({ 'team/mfe1': remoteInfoFor('team/mfe1', integrity) });
    adapters.scopedExternalsRepo.getAll = vi.fn(() => ({
      'team/mfe1': { ...mockExternal_E(), ...mockExternal_F() },
    }));

    const actual = await generateImportMap();

    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'dep-e.js' })]: HASH_E,
      [mockScopeUrl_MFE1({ file: 'dep-f.js' })]: HASH_F,
    });
  });

  it('should skip integrity entries when the file has no hash', async () => {
    const integrity = { 'dep-e.js': HASH_E };
    storeRemotes({ 'team/mfe1': remoteInfoFor('team/mfe1', integrity) });
    adapters.scopedExternalsRepo.getAll = vi.fn(() => ({
      'team/mfe1': { ...mockExternal_E(), ...mockExternal_F() },
    }));

    const actual = await generateImportMap();

    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'dep-e.js' })]: HASH_E,
    });
  });

  it('should add integrity for globally shared externals', async () => {
    const integrity = { 'dep-a.js': HASH_A };
    storeRemotes({ 'team/mfe1': remoteInfoFor('team/mfe1', integrity) });
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({
      'dep-a': mockExternal_A({
        dirty: false,
        versions: [mockVersion_A.v2_1_1({ action: 'share', remotes: ['team/mfe1'] })],
      }),
    }));

    const actual = await generateImportMap();

    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'dep-a.js' })]: HASH_A,
    });
  });

  it('should add integrity for share-scope shared externals', async () => {
    const integrity1 = { 'dep-a.js': HASH_A };
    const integrity2 = { 'dep-b.js': HASH_B };
    storeRemotes({
      'team/mfe1': remoteInfoFor('team/mfe1', integrity1),
      'team/mfe2': remoteInfoFor('team/mfe2', integrity2),
    });
    adapters.sharedExternalsRepo.getScopes = vi.fn(() => ['custom-scope']);
    const sharedForScope = {
      'dep-a': mockExternal_A({
        dirty: false,
        versions: [mockVersion_A.v2_1_1({ action: 'share', remotes: ['team/mfe1'] })],
      }),
    };
    adapters.sharedExternalsRepo.getFromScope = vi.fn(scope =>
      scope === 'custom-scope' ? sharedForScope : {}
    );

    const actual = await generateImportMap();

    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'dep-a.js' })]: HASH_A,
      [mockScopeUrl_MFE2({ file: 'dep-b.js' })]: HASH_B,
    });
  });

  // mfe1 declares `dep-a/sub` as a package of its own and only skips it; mfe2's shared `dep-a` lists it as an entry, so mfe1's scope
  // points at mfe2's file. Its hash is mfe2's; mfe1's own copy, mapped nowhere, gets no row and no `cached`
  // mark (so the record is not rewritten). Its files keep their hashes: the block covers all a remote hashed.
  it('should add integrity for a share-scope file another external serves, and no row of its own', async () => {
    const integrity1 = { 'dep-a-sub.js': HASH_B, 'mfe1-chunk.js': HASH_CHUNK };
    const integrity2 = { 'dep-a.js': HASH_A, 'dep-a-sub.js': HASH_E };
    storeRemotes({
      'team/mfe1': remoteInfoFor('team/mfe1', integrity1),
      'team/mfe2': remoteInfoFor('team/mfe2', integrity2),
    });
    adapters.sharedExternalsRepo.getScopes = vi.fn(() => ['custom-scope']);
    const sharedForScope = {
      'dep-a': mockExternal_A({
        dirty: false,
        versions: [
          mockVersion_A.v2_1_2({
            action: 'share',
            remotes: {
              'team/mfe2': { entries: { 'dep-a': 'dep-a.js', 'dep-a/sub': 'dep-a-sub.js' } },
            },
          }),
        ],
      }),
      'dep-a/sub': mockExternal.shared([
        mockVersion.shared('2.1.1', 'dep-a/sub', {
          action: 'skip',
          remotes: {
            'team/mfe1': {
              file: 'dep-a-sub.js',
              eagerChunks: ['mfe1-chunk.js'],
            },
          },
        }),
      ]),
    };
    adapters.sharedExternalsRepo.getFromScope = vi.fn(scope =>
      scope === 'custom-scope' ? sharedForScope : {}
    );

    const actual = await generateImportMap();

    expect(actual.scopes).toEqual({
      [mockScopeUrl_MFE1()]: { 'dep-a/sub': mockScopeUrl_MFE2({ file: 'dep-a-sub.js' }) },
      [mockScopeUrl_MFE2()]: {
        'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
        'dep-a/sub': mockScopeUrl_MFE2({ file: 'dep-a-sub.js' }),
      },
    });
    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'dep-a-sub.js' })]: HASH_B,
      [mockScopeUrl_MFE1({ file: 'mfe1-chunk.js' })]: HASH_CHUNK,
      [mockScopeUrl_MFE2({ file: 'dep-a.js' })]: HASH_A,
      [mockScopeUrl_MFE2({ file: 'dep-a-sub.js' })]: HASH_E,
    });
    expect(adapters.sharedExternalsRepo.addOrUpdate).not.toHaveBeenCalledWith(
      'dep-a/sub',
      expect.anything(),
      expect.anything()
    );
  });

  it("should add the owner's integrity for its chunk imports", async () => {
    const integrity = { 'dep-a.js': HASH_A, 'shared-chunk.js': HASH_CHUNK };
    storeRemotes({ 'team/mfe1': remoteInfoFor('team/mfe1', integrity) });
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({
      'dep-a': mockExternal_A({
        dirty: false,
        versions: [
          mockVersion_A.v2_1_1({
            action: 'share',
            remotes: {
              'team/mfe1': {
                eagerChunks: ['shared-chunk.js'],
              },
            },
          }),
        ],
      }),
    }));

    const actual = await generateImportMap();

    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'dep-a.js' })]: HASH_A,
      [mockScopeUrl_MFE1({ file: 'shared-chunk.js' })]: HASH_CHUNK,
    });
  });

  // A chunk no owner lists has no row, so its hash cannot follow from one.
  it('should add the hash of a file nothing maps', async () => {
    storeRemotes({ 'team/mfe1': remoteInfoFor('team/mfe1', { 'chunk-unlisted.js': HASH_CHUNK }) });

    const actual = await generateImportMap();

    expect(actual.scopes).toBeUndefined();
    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'chunk-unlisted.js' })]: HASH_CHUNK,
    });
  });

  describe('a build the page takes no package from', () => {
    const FILE = mockScopeUrl_MFE1({ file: 'dep-a.js' });
    const EXPOSED = mockScopeUrl_MFE1({ file: 'component-a.js' });

    const storeBuild = (packageName: string) =>
      storeRemotes({
        'team/mfe1': {
          ...mockRemoteInfo_MFE1(),
          integrity: [
            { hashes: ['component-a.js', HASH_COMP_A] },
            { packages: [packageName], hashes: ['dep-a.js', HASH_A] },
          ],
        },
        'team/mfe2': mockRemoteInfo_MFE2(),
      });
    const storeShared = (type: 'global' | 'strict' | 'shareScope', external: SharedExternal) => {
      adapters.sharedExternalsRepo.getScopes = vi.fn(o =>
        type === 'global' && o?.includeGlobal === false ? [] : ['scope']
      );
      adapters.sharedExternalsRepo.scopeType = vi.fn(() => type);
      adapters.sharedExternalsRepo.getFromScope = vi.fn(scope =>
        type === 'global' || scope === 'scope'
          ? { 'dep-a': external }
          : ({} as Record<string, SharedExternal>)
      );
    };
    // mfe2's 2.1.2 serves both remotes; mfe1's own copy is mapped nowhere.
    const skipped = () =>
      mockExternal_A({
        dirty: false,
        versions: [
          mockVersion_A.v2_1_2({ action: 'share', remotes: ['team/mfe2'] }),
          mockVersion_A.v2_1_1({ action: 'skip', remotes: ['team/mfe1'] }),
        ],
      });

    it.each(['global', 'shareScope'] as const)(
      'should leave out its hashes, in a %s scope',
      async type => {
        storeBuild('dep-a');
        storeShared(type, skipped());

        expect((await generateImportMap()).integrity).toEqual({ [EXPOSED]: HASH_COMP_A });
      }
    );

    it('should keep the hashes of a build that serves', async () => {
      storeBuild('dep-a');
      storeShared(
        'global',
        mockExternal_A({
          dirty: false,
          versions: [mockVersion_A.v2_1_1({ action: 'share', remotes: ['team/mfe1'] })],
        })
      );

      expect((await generateImportMap()).integrity).toEqual({
        [EXPOSED]: HASH_COMP_A,
        [FILE]: HASH_A,
      });
    });

    // `getShared` can offer a strict copy that no map names.
    it('should keep the hashes of any copy in the strict scope', async () => {
      storeBuild('dep-a');
      // mfe2 serves the tag both ship.
      storeShared(
        'strict',
        mockExternal_A({
          dirty: false,
          versions: [
            mockVersion_A.v2_1_1({ action: 'share', remotes: ['team/mfe2', 'team/mfe1'] }),
          ],
        })
      );

      expect((await generateImportMap()).integrity).toHaveProperty([FILE], HASH_A);
    });

    it('should keep the hashes of a scoped external', async () => {
      storeBuild('dep-e');
      adapters.scopedExternalsRepo.getAll = vi.fn(() => ({ 'team/mfe1': mockExternal_E() }));

      expect((await generateImportMap()).integrity).toHaveProperty([FILE], HASH_A);
    });
  });

  it('should add integrity across multiple remotes', async () => {
    const integrity1 = { 'component-a.js': HASH_COMP_A };
    const integrity2 = { 'component-b.js': HASH_COMP_B };
    storeRemotes({
      'team/mfe1': remoteInfoFor('team/mfe1', integrity1),
      'team/mfe2': remoteInfoFor('team/mfe2', integrity2),
    });

    const actual = await generateImportMap();

    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'component-a.js' })]: HASH_COMP_A,
      [mockScopeUrl_MFE2({ file: 'component-b.js' })]: HASH_COMP_B,
    });
  });
});
