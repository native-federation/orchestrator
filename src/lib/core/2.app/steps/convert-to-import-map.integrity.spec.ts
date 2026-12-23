import { ForConvertingToImportMap } from 'lib/core/2.app/driver-ports/init/for-converting-to-import-map';
import { createConvertToImportMap } from './convert-to-import-map';
import { RemoteEntry, SharedInfoActions } from 'lib/core/1.domain';
import { ConfigContract } from 'lib/core/2.app/config';
import { mockConfig } from 'lib/testing/config.mock';
import { mockRemoteEntry_MFE2 } from 'lib/testing/domain/remote-entry/remote-entry.mock';
import { mockScopeUrl_MFE2 } from 'lib/testing/domain/scope-url.mock';
import {
  mockSharedInfoA,
  mockSharedInfoE,
  mockSharedInfoF,
} from 'lib/testing/domain/remote-entry/shared-info.mock';

const HASH_A = 'sha384-AAA';
const HASH_E = 'sha384-EEE';
const HASH_F = 'sha384-FFF';
const HASH_COMP_B = 'sha384-CMP-B';
const HASH_COMP_C = 'sha384-CMP-C';
const HASH_CHUNK = 'sha384-CHK';

describe('createConvertToImportMap (integrity)', () => {
  let convertToImportMap: ForConvertingToImportMap;
  let config: ConfigContract;

  beforeEach(() => {
    config = mockConfig();
    convertToImportMap = createConvertToImportMap(config);
  });

  it('should omit the integrity block when remoteEntry has no integrity map', async () => {
    const entry: RemoteEntry = mockRemoteEntry_MFE2({ shared: [] });

    const importMap = await convertToImportMap({ entry, actions: {} });

    expect(importMap.integrity).toBeUndefined();
  });

  it('should add integrity for exposed remote modules', async () => {
    const entry: RemoteEntry = mockRemoteEntry_MFE2({
      shared: [],
      integrity: { 'component-b.js': HASH_COMP_B, 'component-c.js': HASH_COMP_C },
    });

    const importMap = await convertToImportMap({ entry, actions: {} });

    expect(importMap.integrity).toEqual({
      [mockScopeUrl_MFE2({ file: 'component-b.js' })]: HASH_COMP_B,
      [mockScopeUrl_MFE2({ file: 'component-c.js' })]: HASH_COMP_C,
    });
  });

  it('should add integrity for non-singleton (scoped) shared externals', async () => {
    const entry: RemoteEntry = mockRemoteEntry_MFE2({
      exposes: [],
      shared: [mockSharedInfoE.v1_2_3(), mockSharedInfoF.v1_2_4()],
      integrity: { 'dep-e.js': HASH_E, 'dep-f.js': HASH_F },
    });

    const importMap = await convertToImportMap({ entry, actions: {} });

    expect(importMap.integrity).toEqual({
      [mockScopeUrl_MFE2({ file: 'dep-e.js' })]: HASH_E,
      [mockScopeUrl_MFE2({ file: 'dep-f.js' })]: HASH_F,
    });
  });

  it('should skip integrity entries when the file has no hash', async () => {
    const entry: RemoteEntry = mockRemoteEntry_MFE2({
      exposes: [],
      shared: [mockSharedInfoE.v1_2_3(), mockSharedInfoF.v1_2_4()],
      integrity: { 'dep-e.js': HASH_E },
    });

    const importMap = await convertToImportMap({ entry, actions: {} });

    expect(importMap.integrity).toEqual({
      [mockScopeUrl_MFE2({ file: 'dep-e.js' })]: HASH_E,
    });
  });

  it('should add integrity for singleton scope-action externals', async () => {
    const entry: RemoteEntry = mockRemoteEntry_MFE2({
      exposes: [],
      shared: [mockSharedInfoA.v2_1_2()],
      integrity: { 'dep-a.js': HASH_A },
    });
    const actions: SharedInfoActions = { 'dep-a': { action: 'scope' } };

    const importMap = await convertToImportMap({ entry, actions });

    expect(importMap.integrity).toEqual({
      [mockScopeUrl_MFE2({ file: 'dep-a.js' })]: HASH_A,
    });
  });

  it('should add integrity for share-action externals with shareScope', async () => {
    const entry: RemoteEntry = mockRemoteEntry_MFE2({
      exposes: [],
      shared: [mockSharedInfoA.v2_1_2({ shareScope: 'custom-scope' })],
      integrity: { 'dep-a.js': HASH_A },
    });
    const actions: SharedInfoActions = { 'dep-a': { action: 'share' } };

    const importMap = await convertToImportMap({ entry, actions });

    expect(importMap.integrity).toEqual({
      [mockScopeUrl_MFE2({ file: 'dep-a.js' })]: HASH_A,
    });
  });

  it('should add integrity for globally shared singletons (default case)', async () => {
    const entry: RemoteEntry = mockRemoteEntry_MFE2({
      exposes: [],
      shared: [mockSharedInfoA.v2_1_2()],
      integrity: { 'dep-a.js': HASH_A },
    });
    const actions: SharedInfoActions = { 'dep-a': { action: 'share' } };

    const importMap = await convertToImportMap({ entry, actions });

    expect(importMap.integrity).toEqual({
      [mockScopeUrl_MFE2({ file: 'dep-a.js' })]: HASH_A,
    });
  });

  // The page resolves dep-a to the committed map's file, so this copy's entry is never fetched.
  it('should add no integrity for the entry of a skipped external', async () => {
    const entry: RemoteEntry = mockRemoteEntry_MFE2({
      exposes: [],
      shared: [mockSharedInfoA.v2_1_2()],
      integrity: { 'dep-a.js': HASH_A, 'chunk-a.js': HASH_CHUNK },
    });
    const actions: SharedInfoActions = { 'dep-a': { action: 'skip' } };

    const importMap = await convertToImportMap({ entry, actions });

    expect(importMap.imports).toEqual({});
    expect(importMap.integrity).toEqual({
      [mockScopeUrl_MFE2({ file: 'chunk-a.js' })]: HASH_CHUNK,
    });
  });

  // A chunk no owner lists has no row, so its hash cannot follow from one.
  it('should add the hash of a file nothing maps', async () => {
    const entry = mockRemoteEntry_MFE2({
      exposes: [],
      shared: [],
      integrity: { 'chunk-unlisted.js': HASH_CHUNK },
    });

    const importMap = await convertToImportMap({ entry, actions: {} });

    expect(importMap).toEqual({
      imports: {},
      integrity: { [mockScopeUrl_MFE2({ file: 'chunk-unlisted.js' })]: HASH_CHUNK },
    });
  });

  // The owner's own integrity: a chunk is hashed in the remoteEntry that owns it.
  it("should add the owner's integrity for its chunk imports", async () => {
    const entry: RemoteEntry = mockRemoteEntry_MFE2({
      exposes: [
        {
          key: './cmp',
          outFileName: 'cmp.js',
          eagerChunks: ['exposed-chunk.js'],
        },
      ],
      shared: [
        mockSharedInfoA.v2_1_2({
          eagerChunks: ['shared-chunk.js'],
        }),
      ],
      integrity: { 'shared-chunk.js': HASH_CHUNK, 'exposed-chunk.js': HASH_COMP_C },
    });

    const importMap = await convertToImportMap({
      entry,
      actions: { 'dep-a': { action: 'share' } },
    });

    expect(importMap.integrity).toEqual({
      [mockScopeUrl_MFE2({ file: 'shared-chunk.js' })]: HASH_CHUNK,
      [mockScopeUrl_MFE2({ file: 'exposed-chunk.js' })]: HASH_COMP_C,
    });
  });
});
