import { createFederationResult } from './federation-result.factory';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import { NFError } from 'lib/core/native-federation.error';

describe('createFederationResult', () => {
  // The main entry exports this factory; a host composing init by hand, as before preloading existed, passes
  // no preloadRemoteModule and must still get a result whose preloadRemoteModule is callable.
  it('defaults preloadRemoteModule to a no-op', () => {
    const result = createFederationResult({
      config: mockConfig(),
      adapters: mockAdapters(),
      loadRemoteModule: vi.fn(),
      initRemoteEntryFlow: vi.fn(),
    });

    expect(() => result.preloadRemoteModule('team/mfe1', './x')).not.toThrow();
  });

  it('exposes the preloadRemoteModule it is given', () => {
    const preloadRemoteModule = vi.fn();

    const result = createFederationResult({
      config: mockConfig(),
      adapters: mockAdapters(),
      loadRemoteModule: vi.fn(),
      preloadRemoteModule,
      initRemoteEntryFlow: vi.fn(),
    });

    expect(result.preloadRemoteModule).toBe(preloadRemoteModule);
  });

  it('defaults failedRemotes to an empty list', () => {
    const result = createFederationResult({
      config: mockConfig(),
      adapters: mockAdapters(),
      loadRemoteModule: vi.fn(),
      initRemoteEntryFlow: vi.fn(),
    });

    expect(result.failedRemotes).toEqual([]);
  });

  // The caller asked for this one remote, so a failure is not skipped as at init, also without strictRemoteEntry.
  it.each([true, false])(
    'rejects initRemoteEntry with the error of the load (strictRemoteEntry: %s)',
    async strictRemoteEntry => {
      const config = mockConfig();
      config.strict.strictRemoteEntry = strictRemoteEntry;
      const error = new NFError('[r1] Could not fetch remoteEntry.');
      const afterInitRemoteEntry = vi.fn();
      const result = createFederationResult({
        config,
        adapters: mockAdapters(),
        loadRemoteModule: vi.fn(),
        initRemoteEntryFlow: vi.fn().mockRejectedValue(error),
        afterInitRemoteEntry,
      });

      await expect(result.initRemoteEntry('http://r1/remoteEntry.json', 'r1')).rejects.toBe(error);
      expect(afterInitRemoteEntry).not.toHaveBeenCalled();
    }
  );
});
