import { ForGeneratingImportMap } from '../driver-ports/init/for-generating-import-map';
import { DrivingContract } from '../driving-ports/driving.contract';
import { createGenerateImportMap } from './generate-import-map';
import { LoggingConfig } from '../config/log.contract';
import { ModeConfig } from '../config/mode.contract';
import { Optional } from 'lib/utils/optional';
import { RemoteInfo } from 'lib/core/1.domain';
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
    'remoteInfoRepo' | 'scopedExternalsRepo' | 'sharedExternalsRepo' | 'sharedChunksRepo'
  >;
  let config: LoggingConfig & ModeConfig;

  const remoteInfoFor = (
    mfe: 'team/mfe1' | 'team/mfe2',
    integrity?: Record<string, string>
  ): RemoteInfo => {
    const base = mfe === 'team/mfe1' ? mockRemoteInfo_MFE1() : mockRemoteInfo_MFE2();
    return integrity ? { ...base, integrity } : base;
  };

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();

    adapters.remoteInfoRepo.getAll = vi.fn(() => ({}));
    adapters.scopedExternalsRepo.getAll = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getScopes = vi.fn(() => []);
    adapters.sharedChunksRepo.tryGet = vi.fn(() => Optional.empty<string[]>());
    adapters.remoteInfoRepo.tryGet = vi.fn(() => Optional.empty<RemoteInfo>());

    generateImportMap = createGenerateImportMap(config, adapters);
  });

  it('should omit the integrity block when no remote provides hashes', async () => {
    adapters.remoteInfoRepo.tryGet = vi.fn(remote => {
      if (remote === 'team/mfe1') return Optional.of(remoteInfoFor('team/mfe1'));
      return Optional.empty<RemoteInfo>();
    });
    adapters.remoteInfoRepo.getAll = vi.fn(() => ({
      'team/mfe1': remoteInfoFor('team/mfe1'),
    }));

    const actual = await generateImportMap();

    expect(actual.integrity).toBeUndefined();
  });

  it('should add integrity for exposed remote modules', async () => {
    const integrity = { 'component-a.js': HASH_COMP_A };
    adapters.remoteInfoRepo.tryGet = vi.fn(remote => {
      if (remote === 'team/mfe1') return Optional.of(remoteInfoFor('team/mfe1', integrity));
      return Optional.empty<RemoteInfo>();
    });
    adapters.remoteInfoRepo.getAll = vi.fn(() => ({
      'team/mfe1': remoteInfoFor('team/mfe1', integrity),
    }));

    const actual = await generateImportMap();

    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'component-a.js' })]: HASH_COMP_A,
    });
  });

  it('should add integrity for scoped externals', async () => {
    const integrity = { 'dep-e.js': HASH_E, 'dep-f.js': HASH_F };
    adapters.remoteInfoRepo.tryGet = vi.fn(remote => {
      if (remote === 'team/mfe1') return Optional.of(remoteInfoFor('team/mfe1', integrity));
      return Optional.empty<RemoteInfo>();
    });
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
    adapters.remoteInfoRepo.tryGet = vi.fn(remote => {
      if (remote === 'team/mfe1') return Optional.of(remoteInfoFor('team/mfe1', integrity));
      return Optional.empty<RemoteInfo>();
    });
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
    adapters.remoteInfoRepo.tryGet = vi.fn(remote => {
      if (remote === 'team/mfe1') return Optional.of(remoteInfoFor('team/mfe1', integrity));
      return Optional.empty<RemoteInfo>();
    });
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
    adapters.remoteInfoRepo.tryGet = vi.fn(remote => {
      if (remote === 'team/mfe1') return Optional.of(remoteInfoFor('team/mfe1', integrity1));
      if (remote === 'team/mfe2') return Optional.of(remoteInfoFor('team/mfe2', integrity2));
      return Optional.empty<RemoteInfo>();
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
    });
  });

  // mfe1 ships `dep-a/sub` flat and only skips it; mfe2's shared `dep-a` lists it as an entry, so mfe1's scope
  // points at mfe2's file. Its hash is mfe2's; mfe1's own copy, mapped nowhere, gets no hash, no chunks and
  // no `cached` mark (so the record is not rewritten).
  it('should add integrity for a share-scope file another external serves, and nothing of its own', async () => {
    const integrity1 = { 'dep-a-sub.js': HASH_B, 'mfe1-chunk.js': HASH_CHUNK };
    const integrity2 = { 'dep-a.js': HASH_A, 'dep-a-sub.js': HASH_E };
    adapters.remoteInfoRepo.tryGet = vi.fn(remote => {
      if (remote === 'team/mfe1') return Optional.of(remoteInfoFor('team/mfe1', integrity1));
      if (remote === 'team/mfe2') return Optional.of(remoteInfoFor('team/mfe2', integrity2));
      return Optional.empty<RemoteInfo>();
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
          remotes: { 'team/mfe1': { file: 'dep-a-sub.js', bundle: 'mfe1-bundle' } },
        }),
      ]),
    };
    adapters.sharedExternalsRepo.getFromScope = vi.fn(scope =>
      scope === 'custom-scope' ? sharedForScope : {}
    );
    adapters.sharedChunksRepo.tryGet = vi.fn((remote, bundle) =>
      remote === 'team/mfe1' && bundle === 'mfe1-bundle'
        ? Optional.of(['mfe1-chunk.js'])
        : Optional.empty<string[]>()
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
      [mockScopeUrl_MFE2({ file: 'dep-a.js' })]: HASH_A,
      [mockScopeUrl_MFE2({ file: 'dep-a-sub.js' })]: HASH_E,
    });
    expect(adapters.sharedExternalsRepo.addOrUpdate).not.toHaveBeenCalledWith(
      'dep-a/sub',
      expect.anything(),
      expect.anything()
    );
  });

  it('should add integrity for chunk imports', async () => {
    const integrity = { 'dep-a.js': HASH_A, 'shared-chunk.js': HASH_CHUNK };
    adapters.remoteInfoRepo.tryGet = vi.fn(remote => {
      if (remote === 'team/mfe1') return Optional.of(remoteInfoFor('team/mfe1', integrity));
      return Optional.empty<RemoteInfo>();
    });
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({
      'dep-a': mockExternal_A({
        dirty: false,
        versions: [
          mockVersion_A.v2_1_1({
            action: 'share',
            remotes: { 'team/mfe1': { bundle: 'shared' } },
          }),
        ],
      }),
    }));
    adapters.sharedChunksRepo.tryGet = vi.fn((remote, bundle) => {
      if (remote === 'team/mfe1' && bundle === 'shared') {
        return Optional.of(['shared-chunk.js']);
      }
      return Optional.empty<string[]>();
    });

    const actual = await generateImportMap();

    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'dep-a.js' })]: HASH_A,
      [mockScopeUrl_MFE1({ file: 'shared-chunk.js' })]: HASH_CHUNK,
    });
  });

  it('should add integrity across multiple remotes', async () => {
    const integrity1 = { 'component-a.js': HASH_COMP_A };
    const integrity2 = { 'component-b.js': HASH_COMP_B };
    adapters.remoteInfoRepo.tryGet = vi.fn(remote => {
      if (remote === 'team/mfe1') return Optional.of(remoteInfoFor('team/mfe1', integrity1));
      if (remote === 'team/mfe2') return Optional.of(remoteInfoFor('team/mfe2', integrity2));
      return Optional.empty<RemoteInfo>();
    });
    adapters.remoteInfoRepo.getAll = vi.fn(() => ({
      'team/mfe1': remoteInfoFor('team/mfe1', integrity1),
      'team/mfe2': remoteInfoFor('team/mfe2', integrity2),
    }));

    const actual = await generateImportMap();

    expect(actual.integrity).toEqual({
      [mockScopeUrl_MFE1({ file: 'component-a.js' })]: HASH_COMP_A,
      [mockScopeUrl_MFE2({ file: 'component-b.js' })]: HASH_COMP_B,
    });
  });
});
