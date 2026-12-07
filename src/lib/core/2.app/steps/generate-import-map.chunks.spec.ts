import { ForGeneratingImportMap } from '../driver-ports/init/for-generating-import-map';
import { DrivingContract } from '../driving-ports/driving.contract';
import { createGenerateImportMap } from './generate-import-map';
import { LoggingConfig } from '../config/log.contract';
import { ModeConfig } from '../config/mode.contract';
import { Optional } from 'lib/utils/optional';
import type { ChunkMap, RemoteInfo } from 'lib/core/1.domain';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import {
  mockRemoteInfo_MFE1,
  mockRemoteInfo_MFE2,
} from 'lib/testing/domain/remote-info/remote-info.mock';
import { mockExternal_A } from 'lib/testing/domain/externals/external.mock';
import { mockVersion_A } from 'lib/testing/domain/externals/version.mock';
import { mockScopeUrl_MFE1 } from 'lib/testing/domain/scope-url.mock';

// Not core's default prefix: chunk keys are read verbatim from the owner's map.
const chunk = (name: string): ChunkMap => ({
  [`@owner-chunk/${name}`]: { file: `${name}.js`, initial: true },
});

describe('createGenerateImportMap (chunk-imports)', () => {
  let generateImportMap: ForGeneratingImportMap;
  let adapters: Pick<
    DrivingContract,
    'remoteInfoRepo' | 'scopedExternalsRepo' | 'sharedExternalsRepo' | 'sharedChunksRepo'
  >;
  let config: LoggingConfig & ModeConfig;

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();

    adapters.remoteInfoRepo.getAll = vi.fn(() => ({}));
    adapters.scopedExternalsRepo.getAll = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getScopes = vi.fn(() => []);
    adapters.remoteInfoRepo.tryGet = vi.fn(remote => {
      if (remote === 'team/mfe1') return Optional.of(mockRemoteInfo_MFE1({ exposes: [] }));
      if (remote === 'team/mfe2') return Optional.of(mockRemoteInfo_MFE2({ exposes: [] }));
      return Optional.empty<RemoteInfo>();
    });

    generateImportMap = createGenerateImportMap(config, adapters);
  });

  it('should not add chunk imports when no copy owns chunks', async () => {
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({
      'dep-a': mockExternal_A({
        dirty: false,
        versions: [mockVersion_A.v2_1_1({ action: 'share', remotes: ['team/mfe1'] })],
      }),
    }));

    const actual = await generateImportMap();

    expect(actual.scopes).toBeUndefined();
  });

  it("should map a shared copy's chunks under its owner's scope", async () => {
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({
      'dep-a': mockExternal_A({
        dirty: false,
        versions: [
          mockVersion_A.v2_1_1({
            action: 'share',
            remotes: { 'team/mfe1': { chunks: { ...chunk('shared'), ...chunk('utils') } } },
          }),
        ],
      }),
    }));

    const actual = await generateImportMap();

    expect(actual.scopes).toEqual({
      [mockScopeUrl_MFE1()]: {
        '@owner-chunk/shared': mockScopeUrl_MFE1({ file: 'shared.js' }),
        '@owner-chunk/utils': mockScopeUrl_MFE1({ file: 'utils.js' }),
      },
    });
  });

  // mfe2's copy is skipped, so the page never runs its files or the chunks they import.
  it('should map only the chunks of the copy the map serves', async () => {
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({
      'dep-a': mockExternal_A({
        dirty: false,
        versions: [
          mockVersion_A.v2_1_2({
            action: 'share',
            remotes: { 'team/mfe1': { chunks: chunk('mfe1-chunk') } },
          }),
          mockVersion_A.v2_1_1({
            action: 'skip',
            remotes: { 'team/mfe2': { chunks: chunk('mfe2-chunk') } },
          }),
        ],
      }),
    }));

    const actual = await generateImportMap();

    expect(actual.scopes).toEqual({
      [mockScopeUrl_MFE1()]: {
        '@owner-chunk/mfe1-chunk': mockScopeUrl_MFE1({ file: 'mfe1-chunk.js' }),
      },
    });
  });

  it("should map a scoped external's chunks under its owner's scope", async () => {
    adapters.scopedExternalsRepo.getAll = vi.fn(() => ({
      'team/mfe1': {
        'dep-a': { tag: '1.0.0', chunks: chunk('scoped'), entries: { 'dep-a': 'dep-a.js' } },
      },
    }));

    const actual = await generateImportMap();

    expect(actual.scopes?.[mockScopeUrl_MFE1()]?.['@owner-chunk/scoped']).toBe(
      mockScopeUrl_MFE1({ file: 'scoped.js' })
    );
  });
});
