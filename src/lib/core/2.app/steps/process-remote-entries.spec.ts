import type { Mock } from 'vitest';
import { createProcessRemoteEntries } from './process-remote-entries';
import { ForProcessingRemoteEntries } from '../driver-ports/init/for-processing-remote-entries.port';
import { DrivingContract } from '../driving-ports/driving.contract';
import { LoggingConfig } from '../config/log.contract';
import { Optional } from 'lib/utils/optional';
import { ModeConfig } from 'lib/core/2.app/config/mode.contract';
import { SharedExternal } from 'lib/core/1.domain';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import {
  mockRemoteEntry_MFE1,
  mockRemoteEntry_MFE2,
} from 'lib/testing/domain/remote-entry/remote-entry.mock';
import { mockScopeUrl_MFE1 } from 'lib/testing/domain/scope-url.mock';
import { mockRemoteModuleA } from 'lib/testing/domain/remote-info/remote-module.mock';
import { mockSharedInfo } from 'lib/testing/domain/remote-entry/shared-info.mock';

describe('createProcessRemoteEntries', () => {
  let processRemoteEntries: ForProcessingRemoteEntries;
  let config: LoggingConfig & ModeConfig;
  let adapters: DrivingContract;

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();

    adapters.sharedExternalsRepo.tryGet = vi.fn(_e => Optional.empty<SharedExternal>());

    processRemoteEntries = createProcessRemoteEntries(config, adapters);

    adapters.versionCheck.isValidSemver = vi.fn(() => true);
    adapters.versionCheck.compare = vi.fn(() => 0);
  });

  describe('cleaning up before processing', () => {
    it('should remove the previous cached version if remoteEntry is marked as override', async () => {
      const remoteEntries = [mockRemoteEntry_MFE1({ override: true })];

      await processRemoteEntries(remoteEntries);

      expect(adapters.remoteInfoRepo.remove).toHaveBeenCalledWith('team/mfe1');
      expect(adapters.scopedExternalsRepo.remove).toHaveBeenCalledWith('team/mfe1');
      expect(adapters.sharedChunksRepo.remove).toHaveBeenCalledWith('team/mfe1');
      expect(adapters.sharedExternalsRepo.removeFromAllScopes).toHaveBeenCalledWith(
        new Set(['team/mfe1'])
      );
    });

    it('should evict every overridden remote in a single call', async () => {
      const remoteEntries = [
        mockRemoteEntry_MFE1({ override: true }),
        mockRemoteEntry_MFE2({ override: true }),
      ];

      await processRemoteEntries(remoteEntries);

      expect(adapters.sharedExternalsRepo.removeFromAllScopes).toHaveBeenCalledTimes(1);
      expect(adapters.sharedExternalsRepo.removeFromAllScopes).toHaveBeenCalledWith(
        new Set(['team/mfe1', 'team/mfe2'])
      );
    });

    it('should fall back to evicting per entry when a remote name repeats in the batch', async () => {
      const remoteEntries = [
        mockRemoteEntry_MFE1({ override: true }),
        mockRemoteEntry_MFE1({ override: true }),
      ];

      await processRemoteEntries(remoteEntries);

      expect(adapters.sharedExternalsRepo.removeFromAllScopes).toHaveBeenCalledTimes(2);
      expect(adapters.sharedExternalsRepo.removeFromAllScopes).toHaveBeenNthCalledWith(
        1,
        new Set(['team/mfe1'])
      );
      expect(adapters.sharedExternalsRepo.removeFromAllScopes).toHaveBeenNthCalledWith(
        2,
        new Set(['team/mfe1'])
      );
    });

    it('should not evict a repeated remote name that is not marked as override', async () => {
      const remoteEntries = [
        mockRemoteEntry_MFE1({ override: true }),
        mockRemoteEntry_MFE1({ override: true }),
        mockRemoteEntry_MFE1({ override: false }),
      ];

      await processRemoteEntries(remoteEntries);

      expect(adapters.sharedExternalsRepo.removeFromAllScopes).toHaveBeenCalledTimes(2);
    });

    it('should not remove the old version if the remoteEntry is not marked as override', async () => {
      const remoteEntries = [mockRemoteEntry_MFE1({ override: false })];

      await processRemoteEntries(remoteEntries);

      expect(adapters.remoteInfoRepo.remove).not.toHaveBeenCalled();
      expect(adapters.scopedExternalsRepo.remove).not.toHaveBeenCalled();
      expect(adapters.sharedChunksRepo.remove).not.toHaveBeenCalled();
      expect(adapters.sharedExternalsRepo.removeFromAllScopes).not.toHaveBeenCalled();
    });

    it('should not remove the old version if the remoteEntry is missing the override flag', async () => {
      const remoteEntries = [mockRemoteEntry_MFE1({ override: undefined })];

      await processRemoteEntries(remoteEntries);

      expect(adapters.remoteInfoRepo.remove).not.toHaveBeenCalled();
      expect(adapters.scopedExternalsRepo.remove).not.toHaveBeenCalled();
      expect(adapters.sharedChunksRepo.remove).not.toHaveBeenCalled();
      expect(adapters.sharedExternalsRepo.removeFromAllScopes).not.toHaveBeenCalled();
    });
  });

  describe('process remote infos', () => {
    it('should process remote entries and add them to repositories', async () => {
      const remoteEntries = [mockRemoteEntry_MFE1()];

      await processRemoteEntries(remoteEntries);

      expect(adapters.remoteInfoRepo.addOrUpdate).toHaveBeenCalledTimes(1);
      expect(adapters.remoteInfoRepo.addOrUpdate).toHaveBeenCalledWith('team/mfe1', {
        scopeUrl: mockScopeUrl_MFE1(),
        exposes: [mockRemoteModuleA()],
      });
    });

    it('should propagate the integrity map onto the stored RemoteInfo', async () => {
      const integrity = { 'component-a.js': 'sha384-CMP-A' };
      const remoteEntries = [mockRemoteEntry_MFE1({ integrity })];

      await processRemoteEntries(remoteEntries);

      expect(adapters.remoteInfoRepo.addOrUpdate).toHaveBeenCalledWith('team/mfe1', {
        scopeUrl: mockScopeUrl_MFE1(),
        exposes: [mockRemoteModuleA()],
        integrity,
      });
    });

    it('should omit integrity from the stored RemoteInfo when remoteEntry has none', async () => {
      const remoteEntries = [mockRemoteEntry_MFE1()];

      await processRemoteEntries(remoteEntries);

      const stored = (adapters.remoteInfoRepo.addOrUpdate as Mock).mock.calls[0]![1];
      expect(stored).not.toHaveProperty('integrity');
    });
  });

  // A declared `pool` label reaches storage on the version meta as `pool`, which is what
  // `scopeHasPoolState()` reads.
  // This step used to also set an in-memory flag; it no longer does, because a warm init may not
  // refetch the labelled remote at all (see 1.domain/pooling/pool-state.spec.ts).
  describe('pool labels reach storage', () => {
    it('stores the pool label on the version meta', async () => {
      const remoteEntries = [
        mockRemoteEntry_MFE1({
          shared: [
            mockSharedInfo('dep-a', {
              singleton: true,
              version: '1.0.0',
              requiredVersion: '^1.0.0',
              pool: 'grp',
            }),
          ],
        }),
      ];

      await processRemoteEntries(remoteEntries);

      const stored = (adapters.sharedExternalsRepo.addOrUpdate as Mock).mock.calls.at(-1)![1];
      expect(stored.versions[0].remotes[0].pool).toBe('grp');
    });

    it('leaves the meta without a label when none is declared', async () => {
      const remoteEntries = [
        mockRemoteEntry_MFE1({
          shared: [
            mockSharedInfo('dep-a', {
              singleton: true,
              version: '1.0.0',
              requiredVersion: '^1.0.0',
            }),
          ],
        }),
      ];

      await processRemoteEntries(remoteEntries);

      const stored = (adapters.sharedExternalsRepo.addOrUpdate as Mock).mock.calls.at(-1)![1];
      expect(stored.versions[0].remotes[0].pool).toBeUndefined();
    });
  });

  describe('handling a missing version property', () => {
    it('should handle invalid versions in strict mode', async () => {
      config.strict.strictExternalVersion = true;
      adapters.versionCheck.isValidSemver = vi.fn(() => false);

      const remoteEntries = [
        mockRemoteEntry_MFE1({
          shared: [
            mockSharedInfo('dep-a', { version: 'invalid-version', requiredVersion: '~1.2.1' }),
          ],
        }),
      ];
      await expect(processRemoteEntries(remoteEntries)).rejects.toThrow(
        "Could not process remote 'team/mfe1'"
      );
      expect(config.log.error).toHaveBeenCalledWith(
        2,
        "[team/mfe1][dep-a] Version 'invalid-version' is not a valid version."
      );
    });

    it('should handle undefined versions in strict mode', async () => {
      config.strict.strictExternalVersion = true;
      adapters.versionCheck.isValidSemver = vi.fn(() => false);

      const remoteEntries = [
        mockRemoteEntry_MFE1({
          shared: [mockSharedInfo('dep-a', { version: undefined, requiredVersion: '~1.2.1' })],
        }),
      ];
      await expect(processRemoteEntries(remoteEntries)).rejects.toThrow(
        "Could not process remote 'team/mfe1'"
      );
      expect(config.log.error).toHaveBeenCalledWith(
        2,
        "[team/mfe1][dep-a] Version 'undefined' is not a valid version."
      );
    });
  });
});
