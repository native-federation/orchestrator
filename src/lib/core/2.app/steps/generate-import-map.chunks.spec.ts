import { createGenerateImportMap } from './generate-import-map';
import { Optional } from 'lib/utils/optional';
import type { RemoteInfo } from 'lib/core/1.domain';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import { mockRemoteInfo } from 'lib/testing/domain/remote-info/remote-info.mock';
import { mockExternal_A } from 'lib/testing/domain/externals/external.mock';
import { mockVersion_A } from 'lib/testing/domain/externals/version.mock';
import { mockScopeUrl_MFE1, mockScopeUrl_MFE2 } from 'lib/testing/domain/scope-url.mock';

// Bare chunk names under a prefix of the build's own. Both remotes use one name for different files, as two
// builds may well do.
const remotes: Record<string, RemoteInfo> = {
  'team/mfe1': {
    ...mockRemoteInfo(mockScopeUrl_MFE1()),
    chunkImports: { '@test-chunk/common': 'chunk-1.js', '@test-chunk/route': 'chunk-1-lazy.js' },
  },
  'team/mfe2': {
    ...mockRemoteInfo(mockScopeUrl_MFE2()),
    chunkImports: { '@test-chunk/common': 'chunk-2.js' },
  },
};
const ROWS_1 = {
  '@test-chunk/common': mockScopeUrl_MFE1({ file: 'chunk-1.js' }),
  '@test-chunk/route': mockScopeUrl_MFE1({ file: 'chunk-1-lazy.js' }),
};
const ROWS_2 = { '@test-chunk/common': mockScopeUrl_MFE2({ file: 'chunk-2.js' }) };

describe('createGenerateImportMap (chunk-imports)', () => {
  const setup = (stored: Record<string, RemoteInfo>) => {
    const adapters = mockAdapters();
    adapters.remoteInfoRepo.getAll = vi.fn(() => stored);
    adapters.remoteInfoRepo.tryGet = vi.fn(name => Optional.of(stored[name]));
    adapters.scopedExternalsRepo.getAll = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getScopes = vi.fn(() => []);
    return { adapters, generateImportMap: createGenerateImportMap(mockConfig(), adapters) };
  };

  it("should map every remote's chunks in its own scope", async () => {
    const { generateImportMap } = setup(remotes);

    const actual = await generateImportMap();

    expect(actual.scopes).toEqual({ [mockScopeUrl_MFE1()]: ROWS_1, [mockScopeUrl_MFE2()]: ROWS_2 });
    expect(Object.keys(actual.imports).filter(key => key.startsWith('@test-chunk/'))).toEqual([]);
  });

  it('should create no scope for remotes that import their chunks relatively', async () => {
    const { generateImportMap } = setup({
      'team/mfe1': {
        ...mockRemoteInfo(mockScopeUrl_MFE1()),
        exposes: [{ moduleName: './comp', file: 'comp.js', eagerChunks: ['chunk-1.js'] }],
      },
    });

    expect((await generateImportMap()).scopes).toBeUndefined();
  });

  // mfe2's copy is skipped, so the page never runs its files; its rows are there all the same.
  it('should map the chunks of a remote whose copy another one serves', async () => {
    const { adapters, generateImportMap } = setup(remotes);
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({
      'dep-a': mockExternal_A({
        versions: [
          mockVersion_A.v2_1_2({ action: 'share', remotes: ['team/mfe1'] }),
          mockVersion_A.v2_1_1({ action: 'skip', remotes: ['team/mfe2'] }),
        ],
      }),
    }));

    const actual = await generateImportMap();

    expect(actual.imports['dep-a']).toBe(mockScopeUrl_MFE1({ file: 'dep-a.js' }));
    expect(actual.scopes).toEqual({ [mockScopeUrl_MFE1()]: ROWS_1, [mockScopeUrl_MFE2()]: ROWS_2 });
  });

  // mfe1 runs mfe2's build: that file's chunks resolve in mfe2's scope, not in the consumer's.
  it("should keep a subpool member's scope to its own chunks", async () => {
    const { adapters, generateImportMap } = setup(remotes);
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({
      'dep-a': mockExternal_A({
        versions: [
          mockVersion_A.v2_1_2({
            action: 'skip',
            remotes: {
              'team/mfe2': { servedBy: 'team/mfe2' },
              'team/mfe1': { servedBy: 'team/mfe2' },
            },
          }),
        ],
      }),
    }));

    const served = { 'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }) };
    expect((await generateImportMap()).scopes).toEqual({
      [mockScopeUrl_MFE1()]: { ...served, ...ROWS_1 },
      [mockScopeUrl_MFE2()]: { ...served, ...ROWS_2 },
    });
  });
});
