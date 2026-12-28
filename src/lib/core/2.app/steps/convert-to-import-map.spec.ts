import { ForConvertingToImportMap } from 'lib/core/2.app/driver-ports/init/for-converting-to-import-map';
import { createConvertToImportMap } from './convert-to-import-map';
import { RemoteEntry, SharedInfoActions } from 'lib/core/1.domain';
import { ConfigContract } from 'lib/core/2.app/config';
import { NFError } from 'lib/core/native-federation.error';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import type { DrivingContract } from 'lib/core/2.app/driving-ports/driving.contract';
import {
  mockRemoteEntry_MFE1,
  mockRemoteEntry_MFE2,
} from 'lib/testing/domain/remote-entry/remote-entry.mock';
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
import { eagerRows } from 'lib/testing/chunk-specifiers';

describe('createConvertToImportMap', () => {
  let convertToImportMap: ForConvertingToImportMap;
  let config: ConfigContract;
  let adapters: DrivingContract;

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();
    adapters.scopedExternalsRepo.getAll = vi.fn(() => ({}));
    adapters.sharedExternalsRepo.getFromScope = vi.fn(() => ({}));
    convertToImportMap = createConvertToImportMap(config, adapters);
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
    const chunkImports = { '@mfe2-chunk/shell': 'chunk-Q7.js', '@mfe2-chunk/route': 'chunk-ZK.js' };
    const rows = {
      '@mfe2-chunk/shell': mockScopeUrl_MFE2({ file: 'chunk-Q7.js' }),
      '@mfe2-chunk/route': mockScopeUrl_MFE2({ file: 'chunk-ZK.js' }),
    };

    // The browser resolves `./chunk.js` against the file importing it, which its own build served.
    it('should map no chunk a build imports relatively', async () => {
      const importMap = await convertToImportMap({
        entry: mockRemoteEntry_MFE2({
          exposes: [mockExposedModuleA()],
          shared: [mockSharedInfoA.v2_1_2({ preload: true })],
          chunks: {
            ...eagerRows({ 'dep-a': ['chunk-A.js'] }),
            exposed: { exposes: { [mockExposedModuleA().key]: ['chunk-A.js'] } },
          },
        }),
        actions: { 'dep-a': { action: 'share' } },
      });

      expect(importMap.scopes).toBeUndefined();
    });

    // A name is the build's own choice, so it is read as written and mapped for that remote only.
    it('should map every bare chunk once, beside exposes and shared externals', async () => {
      const importMap = await convertToImportMap({
        entry: mockRemoteEntry_MFE2({
          exposes: [mockExposedModuleA()],
          shared: [mockSharedInfoA.v2_1_2({ preload: true })],
          chunks: {
            ...eagerRows({ 'dep-a': ['chunk-Q7.js'] }),
            exposed: { exposes: { [mockExposedModuleA().key]: ['chunk-Q7.js'] } },
          },
          chunkImports,
        }),
        actions: { 'dep-a': { action: 'share' } },
      });

      expect(importMap).toEqual({
        imports: {
          'team/mfe2/./wc-comp-a': mockScopeUrl_MFE2({ file: 'component-a.js' }),
          'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
        },
        scopes: { [mockScopeUrl_MFE2()]: rows },
      });
    });

    it.each<[string, string | undefined, SharedInfoActions, Record<string, string>]>([
      [
        'a shareScope share',
        'custom-scope',
        { 'dep-a': { action: 'share' } },
        { 'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }) },
      ],
      [
        'a shareScope skip without an override (non-strict)',
        'custom-scope',
        { 'dep-a': { action: 'skip' } },
        { 'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }) },
      ],
      [
        'a skip with an override',
        'custom-scope',
        {
          'dep-a': {
            action: 'skip',
            override: { 'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }) },
          },
        },
        { 'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }) },
      ],
      ['a global skip', undefined, { 'dep-a': { action: 'skip' } }, {}],
    ])(
      "should map the remote's chunks whatever happens to its externals: %s",
      async (_name, shareScope, actions, externals) => {
        const importMap = await convertToImportMap({
          entry: mockRemoteEntry_MFE2({
            exposes: [],
            shared: [mockSharedInfoA.v2_1_2({ ...(shareScope && { shareScope }) })],
            chunkImports,
          }),
          actions,
        });

        expect(importMap.scopes).toEqual({ [mockScopeUrl_MFE2()]: { ...externals, ...rows } });
      }
    );
  });

  // A browser drops a later `imports` row of a name any file already resolved.
  describe('Shared Externals - a name another remote runs through its own scope', () => {
    const entries = { 'dep-a': 'dep-a.js', 'dep-a/sub': 'dep-a-sub.js' };
    const opener = () =>
      convertToImportMap({
        entry: mockRemoteEntry_MFE1({ exposes: [], shared: [mockSharedInfoA.v2_1_2({ entries })] }),
        actions: { 'dep-a': { action: 'share' } },
      });
    const follower = (shared = [mockSharedInfoA.v2_1_2()]) =>
      convertToImportMap({
        entry: mockRemoteEntry_MFE2({ exposes: [], shared }),
        actions: { 'dep-a': { action: 'skip' }, 'dep-b': { action: 'skip' } },
      });
    const privateSub = () => ({
      ...mockSharedInfoA.v2_1_2({ entries: { 'dep-a/sub': 'dep-a-private.js' } }),
      packageName: 'dep-a/sub',
      singleton: false,
    });

    beforeEach(() => {
      const version = { tag: '1.0.0', entries: { 'dep-a': 'dep-a.js' } };
      adapters.scopedExternalsRepo.getAll = vi.fn(() => ({ 'team/other': { 'dep-a': version } }));
    });

    // One entrypoint in the scope and another in `imports` could run the package from two builds.
    it('should map every entrypoint of the package it opens in both places', async () => {
      const files = {
        'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }),
        'dep-a/sub': mockScopeUrl_MFE1({ file: 'dep-a-sub.js' }),
      };

      expect(await opener()).toEqual({ imports: files, scopes: { [mockScopeUrl_MFE1()]: files } });
    });

    it('should map what an earlier load opened, and only that, for a remote that follows it', async () => {
      await opener();

      // Init's map serves dep-b: a row for it would override what a page's own map says.
      expect(await follower([mockSharedInfoA.v2_1_2(), mockSharedInfoB.v2_1_2()])).toEqual({
        imports: {},
        scopes: { [mockScopeUrl_MFE2()]: { 'dep-a': mockScopeUrl_MFE1({ file: 'dep-a.js' }) } },
      });
    });

    // The page may get the name from a map we don't know, which `imports` leaves in place.
    it('should add no rows when no scope maps the name', async () => {
      adapters.scopedExternalsRepo.getAll = vi.fn(() => ({}));

      expect((await opener()).scopes).toBeUndefined();
      expect((await follower()).scopes).toBeUndefined();
    });

    it.each([
      ['before', true],
      ['after', false],
    ])('should keep a private entrypoint listed %s a followed package', async (_, first) => {
      await opener();
      const root = mockSharedInfoA.v2_1_2({ entries });

      const { scopes } = await follower(first ? [privateSub(), root] : [root, privateSub()]);

      expect(scopes![mockScopeUrl_MFE2()]!['dep-a/sub']).toBe(
        mockScopeUrl_MFE2({ file: 'dep-a-private.js' })
      );
    });

    it.each([
      ['before', true],
      ['after', false],
    ])('should keep a private entrypoint listed %s the package it opens', async (_, first) => {
      const root = mockSharedInfoA.v2_1_2({ entries });

      const { scopes } = await convertToImportMap({
        entry: mockRemoteEntry_MFE2({
          exposes: [],
          shared: first ? [privateSub(), root] : [root, privateSub()],
        }),
        actions: { 'dep-a': { action: 'share' } },
      });

      expect(scopes).toEqual({
        [mockScopeUrl_MFE2()]: {
          'dep-a': mockScopeUrl_MFE2({ file: 'dep-a.js' }),
          'dep-a/sub': mockScopeUrl_MFE2({ file: 'dep-a-private.js' }),
        },
      });
    });

    it('should keep the file of a relative opener after a route change', async () => {
      let base = 'http://host/shell/';
      adapters.browser.baseUrl = () => base;
      await convertToImportMap({
        entry: {
          ...mockRemoteEntry_MFE1({ exposes: [], shared: [mockSharedInfoA.v2_1_2()] }),
          url: './mfe1/remoteEntry.json',
        },
        actions: { 'dep-a': { action: 'share' } },
      });
      base = 'http://host/shell/orders/12';

      expect((await follower()).scopes).toEqual({
        [mockScopeUrl_MFE2()]: { 'dep-a': 'http://host/shell/mfe1/dep-a.js' },
      });
    });
  });
});
