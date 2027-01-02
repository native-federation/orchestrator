import type { Mock } from 'vitest';
import { createRemoteEntryProvider } from './remote-entry-provider';
import { RemoteEntry } from 'lib/core/1.domain/remote-entry/remote-entry.contract';
import { ForProvidingRemoteEntries } from 'lib/core/2.app/driving-ports/for-providing-remote-entries.port';
import { mockFederationInfo_MFE1 } from 'lib/testing/domain/remote-entry/federation-info.mock';
import { mockRemoteEntry_MFE1 } from 'lib/testing/domain/remote-entry/remote-entry.mock';
import { mockScopeUrl_MFE1 } from 'lib/testing/domain/scope-url.mock';
import { mockConfig } from 'lib/testing/config.mock';
import { NFError } from 'lib/core/native-federation.error';
import { normalizeRemoteEntry } from 'lib/core/3.adapters/remote-entry/normalize-remote-entry';

// What the gate itself throws for this input, so the row pins pass-through and not the wording.
const normalizeError = (raw: object, url: string) => {
  try {
    normalizeRemoteEntry(raw, url, mockConfig());
  } catch (e) {
    return e;
  }
  throw new Error('expected the gate to throw');
};

describe('createRemoteEntryProvider', () => {
  let remoteEntryProvider: ForProvidingRemoteEntries;

  const mockFetchAPI = (response: Partial<RemoteEntry>, opt: { success: boolean }) => {
    global.fetch = vi.fn(_ => {
      if (opt.success) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve(response),
        } as Response);
      }

      return Promise.resolve({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      } as Response);
    }) as Mock;
  };

  beforeEach(() => {
    remoteEntryProvider = createRemoteEntryProvider(mockConfig());
  });

  describe('provide', () => {
    it('should fetch and return the remote entry', async () => {
      mockFetchAPI(mockFederationInfo_MFE1(), { success: true });

      const result = await remoteEntryProvider.provide(`${mockScopeUrl_MFE1()}remoteEntry.json`);

      const { remoteEntryUrl: _, ...fetched } = mockRemoteEntry_MFE1();
      expect(fetch).toHaveBeenCalledWith(`${mockScopeUrl_MFE1()}remoteEntry.json`, {
        signal: expect.any(AbortSignal),
      });
      expect(result).toEqual(fetched);
    });

    // Files are resolved against `url`, so a tag in it would end up in their paths.
    it('should fetch with the cacheTag but keep it out of the entry url', async () => {
      mockFetchAPI(mockFederationInfo_MFE1(), { success: true });
      const url = `${mockScopeUrl_MFE1()}remoteEntry.json`;

      const result = await remoteEntryProvider.provide(url, { cacheTag: 'feature/a' });

      expect(fetch).toHaveBeenCalledWith(`${url}?cacheTag=feature%2Fa`, {
        signal: expect.any(AbortSignal),
      });
      expect(result.url).toBe(url);
    });

    it('passes the $version gate NFError through unwrapped', async () => {
      const { $version: _, ...legacy } = mockFederationInfo_MFE1();
      mockFetchAPI(legacy as Partial<RemoteEntry>, { success: true });
      const url = `${mockScopeUrl_MFE1()}remoteEntry.json`;

      const error = await remoteEntryProvider.provide(url).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(NFError);
      expect(error).toEqual(normalizeError(legacy, url));
    });

    it('should reject with NFError when fetch fails', async () => {
      mockFetchAPI(mockFederationInfo_MFE1(), { success: false });

      await expect(
        remoteEntryProvider.provide('http://bad.service/remoteEntry.js')
      ).rejects.toEqual(
        new NFError("Fetch of 'http://bad.service/remoteEntry.js' returned 404 - Not Found")
      );
    });

    // A server can refuse only the tagged request, so the message has to name that one.
    it('should name the requested url, cacheTag included, when the fetch fails', async () => {
      mockFetchAPI(mockFederationInfo_MFE1(), { success: false });

      await expect(
        remoteEntryProvider.provide('http://bad.service/remoteEntry.json', { cacheTag: 'v1' })
      ).rejects.toEqual(
        new NFError(
          "Fetch of 'http://bad.service/remoteEntry.json?cacheTag=v1' returned 404 - Not Found"
        )
      );
    });

    it('should reject with NFError when JSON parsing fails', async () => {
      global.fetch = vi.fn(() => {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.reject(new Error('Invalid JSON')),
        } as unknown as Response);
      }) as Mock;

      await expect(
        remoteEntryProvider.provide(`${mockScopeUrl_MFE1()}remoteEntry.json`)
      ).rejects.toEqual(
        new NFError("Fetch of 'http://my.service/mfe1/remoteEntry.json' returned Invalid JSON")
      );
    });

    it('should time out on a body that never ends, naming the requested url', async () => {
      global.fetch = vi.fn(async () => ({ ok: true, json: () => new Promise(() => {}) })) as Mock;
      const provider = createRemoteEntryProvider({ ...mockConfig(), fetchTimeoutMs: 5 });

      await expect(
        provider.provide('http://bad.service/remoteEntry.json', { cacheTag: 'v1' })
      ).rejects.toEqual(
        new NFError(
          "Fetch of 'http://bad.service/remoteEntry.json?cacheTag=v1' timed out after 5 ms"
        )
      );
    });
  });
});
