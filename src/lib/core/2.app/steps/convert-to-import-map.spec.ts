import { ForConvertingToImportMap } from 'lib/core/2.app/driver-ports/init/for-converting-to-import-map';
import { createConvertToImportMap } from './convert-to-import-map';
import { RemoteEntry, SharedInfoActions } from 'lib/core/1.domain';
import { ConfigContract } from 'lib/core/2.app/config';
import { NFError } from 'lib/core/native-federation.error';
import { mockConfig } from 'lib/testing/config.mock';
import { mockRemoteEntry_MFE2 } from 'lib/testing/domain/remote-entry/remote-entry.mock';
import { mockScopeUrl_MFE1, mockScopeUrl_MFE2 } from 'lib/testing/domain/scope-url.mock';
import {
  mockSharedInfoA,
  mockSharedInfoB,
  mockSharedInfoC,
  mockSharedInfoE,
  mockSharedInfoF,
} from 'lib/testing/domain/remote-entry/shared-info.mock';
import {
  mockExposedModuleA,
  mockExposedModuleB,
} from 'lib/testing/domain/remote-entry/exposes-info.mock';
import type { ChunkMap } from 'lib/core/1.domain';

// Not core's default prefix: chunk keys are read verbatim from the owner's map.
const chunk = (name: string, initial = true): ChunkMap => ({
  [`@mfe2-chunk/${name}`]: { file: `${name}.js`, ...(initial && { initial: true as const }) },
});

describe('createConvertToImportMap', () => {
  let convertToImportMap: ForConvertingToImportMap;
  let config: ConfigContract;

  beforeEach(() => {
    config = mockConfig();
    convertToImportMap = createConvertToImportMap(config);
  });

  describe('Remote Entry Exposes', () => {
    it('should add remote entry exposes to importMap', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({ shared: [] });
      const actions: SharedInfoActions = {};

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {
          'team/mfe2/./wc-comp-b': mockScopeUrl_MFE2({ file: 'component-b.js' }),
          'team/mfe2/./wc-comp-c': mockScopeUrl_MFE2({ file: 'component-c.js' }),
        },
      });
    });

    it('should handle empty exposes array', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({ shared: [], exposes: [] });

      const actions: SharedInfoActions = {};

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
      });
    });
  });

  describe('Shared Externals - singleton: false (Scoped)', () => {
    it('should add non-singleton externals to scoped imports', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoE.v1_2_3(), mockSharedInfoF.v1_2_4()],
      });

      const actions: SharedInfoActions = {};

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          'http://my.service/mfe2/': {
            'dep-e': mockScopeUrl_MFE2({ file: 'dep-e.js' }),
            'dep-f': mockScopeUrl_MFE2({ file: 'dep-f.js' }),
          },
        },
      });
    });

    it('should not override for non-singleton externals', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoE.v1_2_3()],
      });
      const actions: SharedInfoActions = {
        'dep-e': {
          action: 'scope',
          override: { 'dep-e': mockScopeUrl_MFE1({ file: 'dep-e.js' }) },
        },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-e': mockScopeUrl_MFE2({ file: 'dep-e.js' }),
          },
        },
      });
    });
  });

  describe('Shared Externals - Singleton with "skip" action', () => {
    it('should skip externals with skip action and no shareScope', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoA.v2_1_2()],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'skip' },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
      });
    });

    it('should handle skip action with override and shareScope', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoA.v2_1_2({ shareScope: 'custom-scope' })],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'skip', override: { 'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }) } },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }),
          },
        },
      });
    });

    it('should honour an override on a global skip, which pooling writes', async () => {
      // A global skip normally inherits the one global mapping and needs no entry of its own. Pooling
      // writes an override when the loaded remote joins the subpool of a build the map does not already serve
      // from — a committed island, whose files live nowhere but its own scope. Without this the remote
      // resolves through the global winner and runs a combination nothing shipped.
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoA.v2_1_2()],
      });
      const actions: SharedInfoActions = {
        'dep-a': {
          action: 'skip',
          override: { 'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }) },
        },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }),
          },
        },
      });
    });

    it('should remap all entrypoints when skip action has a multi-entry override', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoA.v2_1_2({ shareScope: 'custom-scope' })],
      });
      const actions: SharedInfoActions = {
        'dep-a': {
          action: 'skip',
          override: {
            'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }),
            'dep-a/sub': mockScopeUrl_MFE1({ file: 'dep-a-sub.js' }),
          },
        },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }),
            'dep-a/sub': mockScopeUrl_MFE1({ file: 'dep-a-sub.js' }),
          },
        },
      });
    });

    // A skip is wholly covered by its override, so nothing of the remote's own build is mapped beside it.
    it('should map a skip from its override alone', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [
          mockSharedInfoA.v2_1_2({
            shareScope: 'custom-scope',
            entries: { 'dep-a': 'dep-a.js', 'dep-a/sub': 'dep-a-sub.js' },
          }),
        ],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'skip', override: { 'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }) } },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }),
          },
        },
      });
    });

    it('should fall back to the own scope when skip has shareScope but no override (non-strict)', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoA.v2_1_2({ shareScope: 'custom-scope' })],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'skip' },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
          },
        },
      });
      expect(config.log.error).toHaveBeenCalled();
    });

    it('should throw under strictImportMap when skip has shareScope but no override', async () => {
      config.strict.strictImportMap = true;
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoA.v2_1_2({ shareScope: 'custom-scope' })],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'skip' },
      };

      await expect(convertToImportMap({ entry: remoteEntry, actions })).rejects.toThrow(NFError);
    });
  });

  describe('Shared Externals - Singleton with "scope" action', () => {
    it('should add scoped externals with scope action', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoA.v2_1_2({ shareScope: 'custom-scope' })],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'scope' },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
          },
        },
      });
    });
  });

  describe('Shared Externals - Singleton shareScope with "share" action', () => {
    it('should add the shared external to the specific scope when shareScope is defined', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoA.v2_1_2({ shareScope: 'custom-scope' })],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'share' },
      };
      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
          },
        },
      });
    });
  });

  describe('Shared Externals - Singleton with "share" action', () => {
    it('should add globally shared externals with no shareScope', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoA.v2_1_2(), mockSharedInfoB.v2_1_2()],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'share' },
        'dep-b': { action: 'share' },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {
          'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
          'dep-b': mockScopeUrl_MFE2({ file: 'dep-b.js' }),
        },
      });
    });

    it('should skip singleton externals without actions defined', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [mockSharedInfoA.v2_1_2()],
      });
      const actions: SharedInfoActions = {};

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
      });
    });
  });

  describe('Combined Functionality', () => {
    it('should handle remote entry with both exposes and shared externals', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [mockExposedModuleA(), mockExposedModuleB()],
        shared: [mockSharedInfoA.v2_1_2()],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'share' },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {
          'team/mfe2/./wc-comp-a': mockScopeUrl_MFE2({ file: 'component-a.js' }),
          'team/mfe2/./wc-comp-b': mockScopeUrl_MFE2({ file: 'component-b.js' }),
          'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
        },
      });
    });

    it('should handle mixed singleton and non-singleton externals', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [
          mockSharedInfoA.v2_1_2({ singleton: true }), // Shared
          mockSharedInfoB.v2_1_1({ singleton: false }), // Scoped
          mockSharedInfoC.v2_2_1({ singleton: true }), // Scoped
        ],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'share' },
        'dep-c': { action: 'scope' },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {
          'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
        },
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-b': mockScopeUrl_MFE2({ file: 'dep-b.js' }),
            'dep-c': mockScopeUrl_MFE2({ file: 'dep-c.js' }),
          },
        },
      });
    });
  });

  describe('Shared Externals - secondary entrypoints (entries)', () => {
    it('should expand entries for non-singleton scoped externals', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [
          mockSharedInfoE.v1_2_3({ entries: { 'dep-e': 'dep-e.js', 'dep-e/sub': 'dep-e-sub.js' } }),
        ],
      });
      const actions: SharedInfoActions = {};

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-e': mockScopeUrl_MFE2({ file: 'dep-e.js' }),
            'dep-e/sub': mockScopeUrl_MFE2({ file: 'dep-e-sub.js' }),
          },
        },
      });
    });

    it('should expand entries for singleton "scope" action externals', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [
          mockSharedInfoA.v2_1_2({
            shareScope: 'custom-scope',
            entries: { 'dep-a': 'dep-a.js', 'dep-a/sub': 'dep-a-sub.js' },
          }),
        ],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'scope' },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {},
        scopes: {
          [mockScopeUrl_MFE2()]: {
            'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
            'dep-a/sub': mockScopeUrl_MFE2({ file: 'dep-a-sub.js' }),
          },
        },
      });
    });

    it('should expand entries for globally shared externals', async () => {
      const remoteEntry: RemoteEntry = mockRemoteEntry_MFE2({
        exposes: [],
        shared: [
          mockSharedInfoA.v2_1_2({
            entries: { 'dep-a': 'dep-a.js', 'dep-a/sub': 'dep-a-sub.js' },
          }),
        ],
      });
      const actions: SharedInfoActions = {
        'dep-a': { action: 'share' },
      };

      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      expect(importMap).toEqual({
        imports: {
          'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
          'dep-a/sub': mockScopeUrl_MFE2({ file: 'dep-a-sub.js' }),
        },
      });
    });
  });

  describe('Chunk Imports', () => {
    const scope = () => importMapScope;
    let importMapScope: Record<string, string> | undefined;
    const convert = async (remoteEntry: RemoteEntry, actions: SharedInfoActions) => {
      const importMap = await convertToImportMap({ entry: remoteEntry, actions });
      importMapScope = importMap.scopes?.[mockScopeUrl_MFE2()];
      return importMap;
    };

    it('should not add chunk imports when no record owns chunks', async () => {
      const importMap = await convert(
        mockRemoteEntry_MFE2({ exposes: [], shared: [mockSharedInfoA.v2_1_2()] }),
        { 'dep-a': { action: 'share' } }
      );

      expect(importMap.scopes).toBeUndefined();
    });

    it("should map a shared external's own chunks under the remote's scope", async () => {
      const importMap = await convert(
        mockRemoteEntry_MFE2({
          exposes: [],
          shared: [mockSharedInfoA.v2_1_2({ chunks: { ...chunk('shared'), ...chunk('utils') } })],
        }),
        { 'dep-a': { action: 'share' } }
      );

      expect(scope()).toEqual({
        '@mfe2-chunk/shared': mockScopeUrl_MFE2({ file: 'shared.js' }),
        '@mfe2-chunk/utils': mockScopeUrl_MFE2({ file: 'utils.js' }),
      });
      expect(Object.keys(importMap.imports)).toEqual(['dep-a']);
    });

    it('should map the chunks of every record, each under its owner scope', async () => {
      await convert(
        mockRemoteEntry_MFE2({
          exposes: [],
          shared: [
            mockSharedInfoA.v2_1_2({ chunks: chunk('shared') }),
            mockSharedInfoB.v2_1_2({ chunks: chunk('vendor') }),
          ],
        }),
        { 'dep-a': { action: 'share' }, 'dep-b': { action: 'share' } }
      );

      expect(scope()).toEqual({
        '@mfe2-chunk/shared': mockScopeUrl_MFE2({ file: 'shared.js' }),
        '@mfe2-chunk/vendor': mockScopeUrl_MFE2({ file: 'vendor.js' }),
      });
    });

    it('should map the chunks of a non-singleton external', async () => {
      await convert(
        mockRemoteEntry_MFE2({
          exposes: [],
          shared: [mockSharedInfoE.v1_2_3({ chunks: chunk('scoped') })],
        }),
        {}
      );

      expect(scope()).toMatchObject({
        '@mfe2-chunk/scoped': mockScopeUrl_MFE2({ file: 'scoped.js' }),
      });
    });

    // The import prefix is per build, so the key is the map's own, never derived from the file.
    it('should read the chunk key verbatim, whatever the file is called', async () => {
      await convert(
        mockRemoteEntry_MFE2({
          exposes: [],
          shared: [
            mockSharedInfoA.v2_1_2({ chunks: { '@custom/any-name': { file: 'other.mjs' } } }),
          ],
        }),
        { 'dep-a': { action: 'share' } }
      );

      expect(scope()).toEqual({ '@custom/any-name': mockScopeUrl_MFE2({ file: 'other.mjs' }) });
    });

    it('should create no scope for an empty chunk map', async () => {
      const importMap = await convert(
        mockRemoteEntry_MFE2({ exposes: [], shared: [mockSharedInfoA.v2_1_2({ chunks: {} })] }),
        { 'dep-a': { action: 'share' } }
      );

      expect(importMap.scopes).toBeUndefined();
    });

    // A lazy row is imported by the owner's own code at runtime, so the map needs it as much as an initial one.
    it('should map lazy rows as well as initial ones', async () => {
      await convert(
        mockRemoteEntry_MFE2({
          exposes: [],
          shared: [
            mockSharedInfoA.v2_1_2({ chunks: { ...chunk('eager'), ...chunk('lazy', false) } }),
          ],
        }),
        { 'dep-a': { action: 'share' } }
      );

      expect(scope()).toEqual({
        '@mfe2-chunk/eager': mockScopeUrl_MFE2({ file: 'eager.js' }),
        '@mfe2-chunk/lazy': mockScopeUrl_MFE2({ file: 'lazy.js' }),
      });
    });

    it('should add chunk imports alongside exposes and shared externals', async () => {
      const importMap = await convert(
        mockRemoteEntry_MFE2({
          exposes: [{ ...mockExposedModuleA(), chunks: chunk('exposed') }],
          shared: [mockSharedInfoA.v2_1_2({ chunks: chunk('shared') })],
        }),
        { 'dep-a': { action: 'share' } }
      );

      expect(importMap).toEqual({
        imports: {
          'team/mfe2/./wc-comp-a': mockScopeUrl_MFE2({ file: 'component-a.js' }),
          'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
        },
        scopes: {
          [mockScopeUrl_MFE2()]: {
            '@mfe2-chunk/shared': mockScopeUrl_MFE2({ file: 'shared.js' }),
            '@mfe2-chunk/exposed': mockScopeUrl_MFE2({ file: 'exposed.js' }),
          },
        },
      });
    });

    // One initial and one lazy row whose keys the file names do not give, hashed in the remote's own integrity.
    const owned: ChunkMap = {
      '@mfe2-chunk/shell': { file: 'chunk-Q7.js', initial: true },
      '@mfe2-chunk/route': { file: 'chunk-ZK.js' },
    };
    const ownedIntegrity = { 'chunk-Q7.js': 'sha384-Q7', 'chunk-ZK.js': 'sha384-ZK' };

    it.each<[string, string | undefined, SharedInfoActions]>([
      ['a shareScope share', 'custom-scope', { 'dep-a': { action: 'share' } }],
      ['a scope action', undefined, { 'dep-a': { action: 'scope' } }],
      [
        'a shareScope skip without an override (non-strict)',
        'custom-scope',
        { 'dep-a': { action: 'skip' } },
      ],
    ])(
      "should map the remote's own chunks with its own files for %s",
      async (_name, shareScope, actions) => {
        const importMap = await convert(
          mockRemoteEntry_MFE2({
            exposes: [],
            integrity: ownedIntegrity,
            shared: [mockSharedInfoA.v2_1_2({ chunks: owned, ...(shareScope && { shareScope }) })],
          }),
          actions
        );

        expect(scope()).toEqual({
          'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
          '@mfe2-chunk/shell': mockScopeUrl_MFE2({ file: 'chunk-Q7.js' }),
          '@mfe2-chunk/route': mockScopeUrl_MFE2({ file: 'chunk-ZK.js' }),
        });
        expect(importMap.integrity).toEqual({
          [mockScopeUrl_MFE2({ file: 'chunk-Q7.js' })]: 'sha384-Q7',
          [mockScopeUrl_MFE2({ file: 'chunk-ZK.js' })]: 'sha384-ZK',
        });
      }
    );

    // The remote's own files never run for a skip, so neither do the chunks they import.
    it.each<[string, string | undefined, SharedInfoActions]>([
      [
        'a skip with an override',
        'custom-scope',
        {
          'dep-a': {
            action: 'skip',
            override: { 'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }) },
          },
        },
      ],
      ['a global skip', undefined, { 'dep-a': { action: 'skip' } }],
    ])('should map no chunks for %s', async (_name, shareScope, actions) => {
      const importMap = await convert(
        mockRemoteEntry_MFE2({
          exposes: [],
          integrity: ownedIntegrity,
          shared: [mockSharedInfoA.v2_1_2({ chunks: owned, ...(shareScope && { shareScope }) })],
        }),
        actions
      );

      const keys = [
        ...Object.keys(importMap.imports),
        ...Object.values(importMap.scopes ?? {}).flatMap(rows => Object.keys(rows)),
      ];
      expect(keys.filter(key => key.startsWith('@mfe2-chunk/'))).toEqual([]);
      expect(importMap.integrity).toBeUndefined();
    });
  });
});
