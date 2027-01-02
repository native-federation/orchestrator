/**
 * @vitest-environment node
 */
import type { Mock } from 'vitest';
import { createFsRemoteEntryProvider } from './fs-remote-entry-provider';
import { NFError } from 'lib/core/native-federation.error';
import { readSourceBytes } from 'lib/node/utils/read-source';
import { createRemoteEntryProvider } from 'lib/core/3.adapters/http/remote-entry-provider';
import { mockConfig } from 'lib/testing/config.mock';

vi.mock('lib/node/utils/read-source', () => ({
  readSourceBytes: vi.fn(),
}));

describe('createFsRemoteEntryProvider', () => {
  const readBytes = readSourceBytes as Mock;

  beforeEach(() => {
    readBytes.mockReset();
  });

  it('reads and parses the remote entry JSON', async () => {
    readBytes.mockResolvedValue(
      new TextEncoder().encode(
        JSON.stringify({ $version: 'v5', name: 'r', exposes: [], shared: [] })
      ).buffer
    );

    const result = await createFsRemoteEntryProvider(mockConfig()).provide(
      'http://r/remoteEntry.json'
    );

    expect(result.name).toBe('r');
    expect(result.url).toBe('http://r/remoteEntry.json');
  });

  it('reads with the cacheTag but keeps it out of the entry url', async () => {
    readBytes.mockResolvedValue(
      new TextEncoder().encode(
        JSON.stringify({ $version: 'v5', name: 'r', exposes: [], shared: [] })
      ).buffer
    );

    const result = await createFsRemoteEntryProvider(mockConfig()).provide(
      'http://r/remoteEntry.json',
      { cacheTag: 'v1' }
    );

    expect(readBytes).toHaveBeenCalledWith('http://r/remoteEntry.json', 30_000, 'v1');
    expect(result.url).toBe('http://r/remoteEntry.json');
  });

  it('sets url to the source URL, over a url in the payload', async () => {
    readBytes.mockResolvedValue(
      new TextEncoder().encode(
        JSON.stringify({
          $version: 'v5',
          name: 'r',
          exposes: [],
          shared: [],
          url: 'http://canonical/remoteEntry.json',
        })
      ).buffer
    );

    const result =
      await createFsRemoteEntryProvider(mockConfig()).provide('/local/remoteEntry.json');

    expect(result.url).toBe('/local/remoteEntry.json');
  });

  it('wraps fs/fetch errors in NFError', async () => {
    readBytes.mockRejectedValue(new Error('ENOENT'));

    await expect(
      createFsRemoteEntryProvider(mockConfig()).provide('/missing.json')
    ).rejects.toEqual(new NFError("Read of '/missing.json' returned ENOENT"));
  });

  it('passes NFError through unchanged', async () => {
    const upstream = new NFError('404 - Not Found');
    readBytes.mockRejectedValue(upstream);

    await expect(
      createFsRemoteEntryProvider(mockConfig()).provide('http://nope/remoteEntry.json')
    ).rejects.toBe(upstream);
  });
  // Node reads every remote entry through this provider, http URLs included, so an entry must reach the domain
  // as the browser provider delivers it.
  it('gives the same remote entry as the browser provider', async () => {
    const meta = {
      singleton: true,
      strictVersion: false,
      requiredVersion: '^17.0.0',
      version: '17.0.0',
    };
    const entry = {
      $version: 'v5',
      name: 'r',
      exposes: [],
      shared: [
        {
          ...meta,
          packageName: '@fw/core',
          entries: { '@fw/core': '_fw_core.js', '@fw/core/sub': '_fw_core_sub.js' },
          preload: true,
        },
        { ...meta, packageName: '@s/c/table', entries: { '@s/c/table': 'table.js' } },
      ],
      chunks: { 'browser-core': { packages: ['@fw/core'], eager: ['chunk-core.js'] } },
      chunkImports: { '@r-chunk/core': 'chunk-core.js' },
    };
    const url = 'http://r/remoteEntry.json';
    readBytes.mockResolvedValue(new TextEncoder().encode(JSON.stringify(entry)).buffer);
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(entry)));

    try {
      const viaFs = await createFsRemoteEntryProvider(mockConfig()).provide(url);
      const viaHttp = await createRemoteEntryProvider(mockConfig()).provide(url);

      expect(viaFs).toEqual(viaHttp);
      expect(viaFs.shared).toEqual(entry.shared);
    } finally {
      fetchMock.mockRestore();
    }
  });

  // Each provider wraps only its own I/O errors; the gate's NFError reaches the caller as thrown.
  it('passes the $version gate NFError through unwrapped, as the browser provider does', async () => {
    const url = 'http://r/remoteEntry.json';
    const body = JSON.stringify({ $version: 'v4', name: 'r', exposes: [], shared: [] });
    readBytes.mockResolvedValue(new TextEncoder().encode(body).buffer);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body));

    try {
      const viaFs = await createFsRemoteEntryProvider(mockConfig())
        .provide(url)
        .catch((e: unknown) => e);
      const viaHttp = await createRemoteEntryProvider(mockConfig())
        .provide(url)
        .catch((e: unknown) => e);

      expect(viaFs).toBeInstanceOf(NFError);
      expect((viaFs as NFError).message).not.toMatch(/^Read of /);
      expect((viaFs as NFError).message).toEqual((viaHttp as NFError).message);
    } finally {
      fetchMock.mockRestore();
    }
  });
});
