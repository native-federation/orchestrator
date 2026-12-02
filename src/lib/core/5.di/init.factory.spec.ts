import { INIT_FLOW_FACTORY } from './init.factory';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import { mockRemoteEntry_MFE1 } from 'lib/testing/domain/remote-entry/remote-entry.mock';
import { mockScopeUrl_MFE1 } from 'lib/testing/domain/scope-url.mock';
import type { RemoteEntry } from 'lib/core/1.domain';

describe('INIT_FLOW_FACTORY', () => {
  // A host with its own remote entry provider passes it in here (as node does), so the transform must apply to it.
  it('applies devtools.transformRemoteEntryFn to the remote entry provider it is given', async () => {
    const adapters = mockAdapters();
    vi.mocked(adapters.remoteEntryProvider.provide).mockResolvedValue(mockRemoteEntry_MFE1());
    const config = mockConfig();
    config.devtools.transformRemoteEntryFn = (entry: RemoteEntry) => ({ ...entry, exposes: [] });

    const factory = INIT_FLOW_FACTORY({ config, adapters });

    await expect(
      factory.adapters.remoteEntryProvider.provide(mockScopeUrl_MFE1({ file: 'remoteEntry.json' }))
    ).resolves.toEqual({ ...mockRemoteEntry_MFE1(), exposes: [] });
  });

  // ConfigContract is public: a config built by hand for 4.10 has no `enable` and must keep its transform.
  it('applies the transform when the config does not say whether devtools are enabled', async () => {
    const adapters = mockAdapters();
    vi.mocked(adapters.remoteEntryProvider.provide).mockResolvedValue(mockRemoteEntry_MFE1());
    const config = mockConfig();
    delete (config.devtools as { enable?: boolean }).enable;
    config.devtools.transformRemoteEntryFn = (entry: RemoteEntry) => ({ ...entry, exposes: [] });

    await expect(
      INIT_FLOW_FACTORY({ config, adapters }).adapters.remoteEntryProvider.provide(
        mockScopeUrl_MFE1({ file: 'remoteEntry.json' })
      )
    ).resolves.toEqual({ ...mockRemoteEntry_MFE1(), exposes: [] });
  });

  it('leaves the provider alone when devtools are disabled', () => {
    const adapters = mockAdapters();
    const config = mockConfig();
    config.devtools.enable = false;
    config.devtools.transformRemoteEntryFn = (entry: RemoteEntry) => entry;

    expect(INIT_FLOW_FACTORY({ config, adapters }).adapters).toBe(adapters);
  });
});
