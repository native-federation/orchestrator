import { createStoreRemoteEntry } from './store-remote-entry';
import { normalizeRemoteEntry } from 'lib/core/3.adapters/remote-entry/normalize-remote-entry';
import { createCacheStore } from 'lib/core/3.adapters/storage/cache.store';
import { createModeConfig } from 'lib/core/4.config/mode/mode.config';
import { createStorageHandlerMock } from 'lib/testing/handlers/storage.mock';
import { mockConfig } from 'lib/testing/config.mock';
import { convertV4RemoteEntry } from 'lib/v4/convert-v4-remote-entry';
import type { DrivingContract } from '../driving-ports/driving.contract';

// Core 4.14 writes the app's version at the top of remoteEntry.json (core #369). Nothing reads it back: it is
// kept for tools that read the storage, from the fetched JSON through the converter to the stored remote.
describe('storing the app version of a remote entry', () => {
  const URL = 'http://mfe1/remoteEntry.json';

  it.each([
    ['a v5 entry', 'v5'],
    ['a converted v4 entry', 'v4'],
  ])('keeps the top-level version of %s', (_, $version) => {
    const { remoteInfoRepo } = createCacheStore({
      storage: createStorageHandlerMock({}),
      clearStorage: false,
    });
    const config = {
      ...mockConfig(),
      ...createModeConfig({ convertLegacyRemoteEntryFn: convertV4RemoteEntry }),
    };
    // No shared records, so only the remote info repository is reached.
    const storeRemoteEntry = createStoreRemoteEntry(
      config,
      { remoteInfoRepo } as unknown as DrivingContract,
      0
    );
    const fetched = { $version, name: 'mfe1', version: '1.2.3', exposes: [], shared: [] };

    storeRemoteEntry(
      { ...normalizeRemoteEntry(fetched, URL, config), remoteEntryUrl: URL },
      () => {}
    );

    expect(remoteInfoRepo.tryGet('mfe1').get()?.version).toBe('1.2.3');
  });
});
