import type { Mock } from 'vitest';
import { createManifestProvider } from './manifest-provider';
import { FederationManifest } from 'lib/core/1.domain/remote-entry/manifest.contract';
import { ForProvidingManifest } from 'lib/core/2.app/driving-ports/for-providing-manifest.port';
import { mockConfig } from 'lib/testing/config.mock';
import { NFError } from 'lib/core/native-federation.error';

describe('createManifestProvider', () => {
  let manifestProvider: ForProvidingManifest;

  const mockFetchAPI = (response: FederationManifest) => {
    global.fetch = vi.fn(url => {
      if (url === 'http://my.service/manifest.json')
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve(response),
        } as Response);

      return Promise.resolve({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response);
    }) as Mock;
  };

  beforeEach(() => {
    mockFetchAPI({});
    manifestProvider = createManifestProvider(mockConfig());
  });

  describe('initialization', () => {
    it('should create a valid provider instance', () => {
      expect(manifestProvider).toBeDefined();
      expect(typeof manifestProvider.provide).toBe('function');
    });
  });

  describe('provide', () => {
    it('should return the manifest directly when provided with an object', async () => {
      const manifest = {
        'team/mfe1': 'https://my.service/remoteEntry.json',
      };

      const result = await manifestProvider.provide(manifest);

      expect(result).toEqual(manifest);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('should fetch the manifest from URL when provided with a string', async () => {
      const manifest = {
        'team/mfe1': 'https://my.service/remoteEntry.json',
      };
      mockFetchAPI(manifest);

      const manifestUrl = 'http://my.service/manifest.json';

      const result = await manifestProvider.provide(manifestUrl);

      expect(fetch).toHaveBeenCalledWith(manifestUrl, { signal: expect.any(AbortSignal) });
      expect(result).toEqual(manifest);
    });

    it('should handle fetch errors properly', async () => {
      const manifestUrl = 'http://bad.service/manifest.json';

      await expect(manifestProvider.provide(manifestUrl)).rejects.toEqual(
        new NFError("Fetch of 'http://bad.service/manifest.json' returned 404 - Not Found")
      );
    });

    it('should handle JSON parsing errors for manifest', async () => {
      global.fetch = vi.fn(() => {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.reject(new Error('Invalid JSON')),
        } as unknown as Response);
      }) as Mock;

      const manifestUrl = 'http://bad.service/manifest.json';

      await expect(manifestProvider.provide(manifestUrl)).rejects.toEqual(
        new NFError("Fetch of 'http://bad.service/manifest.json' returned Invalid JSON")
      );
    });

    it('should time out on a body that never ends', async () => {
      global.fetch = vi.fn(async () => ({ ok: true, json: () => new Promise(() => {}) })) as Mock;
      const provider = createManifestProvider({ ...mockConfig(), fetchTimeoutMs: 5 });

      await expect(provider.provide('http://bad.service/manifest.json')).rejects.toEqual(
        new NFError("Fetch of 'http://bad.service/manifest.json' timed out after 5 ms")
      );
    });
  });
});
