/**
 * @vitest-environment node
 */
import type { Mock } from 'vitest';
import * as fs from 'node:fs/promises';
import { readSourceBytes } from './read-source';
import { NFError } from 'lib/core/native-federation.error';

vi.mock('node:fs/promises', () => ({
  readFile: vi.fn(),
}));

describe('readSourceBytes', () => {
  const readFile = fs.readFile as unknown as Mock;

  beforeEach(() => {
    readFile.mockReset();
  });

  describe('http(s) URLs', () => {
    it('fetches over http and returns the response body as ArrayBuffer', async () => {
      const expected = Buffer.from('hello').buffer;
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: () => Promise.resolve(expected),
      } as unknown as Response);

      const result = await readSourceBytes('http://example.com/x.json', 30_000);

      expect(fetch).toHaveBeenCalledWith('http://example.com/x.json', {
        signal: expect.any(AbortSignal),
      });
      expect(result).toBe(expected);
      expect(readFile).not.toHaveBeenCalled();
    });

    it('fetches over https as well', async () => {
      const expected = new ArrayBuffer(0);
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: () => Promise.resolve(expected),
      } as unknown as Response);

      await readSourceBytes('https://example.com/x.json', 30_000);

      expect(fetch).toHaveBeenCalledWith('https://example.com/x.json', {
        signal: expect.any(AbortSignal),
      });
    });

    it('adds the cacheTag to the request', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      } as unknown as Response);

      await readSourceBytes('http://example.com/x.json', 30_000, 'v1');

      expect(fetch).toHaveBeenCalledWith('http://example.com/x.json?cacheTag=v1', {
        signal: expect.any(AbortSignal),
      });
    });

    it('throws NFError on non-ok response', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
      } as unknown as Response);

      await expect(readSourceBytes('http://bad.example/x.json', 30_000)).rejects.toEqual(
        new NFError('503 - Service Unavailable')
      );
    });

    it('times out on a body that never ends, naming the requested url', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: () => new Promise(() => {}),
      } as unknown as Response);

      await expect(readSourceBytes('http://bad.example/x.json', 5, 'v1')).rejects.toEqual(
        new NFError("Fetch of 'http://bad.example/x.json?cacheTag=v1' timed out after 5 ms")
      );
    });
  });

  describe('file URLs and paths', () => {
    // A tag in a plain path would be part of the file name (ENOENT).
    it.each(['./dist/x.json', 'file:///dist/x.json'])(
      'reads %s without the cacheTag',
      async input => {
        readFile.mockResolvedValue(Buffer.from('{}'));

        await readSourceBytes(input, 30_000, 'v1');

        expect(readFile).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/dist\/x\.json$/));
      }
    );

    it('reads a file:// URL via fs.readFile after converting to path', async () => {
      const payload = Buffer.from('{"a":1}');
      readFile.mockResolvedValue(payload);

      const result = await readSourceBytes('file:///tmp/x.json', 30_000);

      expect(readFile).toHaveBeenCalledWith('/tmp/x.json');
      expect(new Uint8Array(result)).toEqual(new Uint8Array(payload));
    });

    it('reads a plain absolute path via fs.readFile', async () => {
      const payload = Buffer.from('content');
      readFile.mockResolvedValue(payload);

      const result = await readSourceBytes('/etc/hosts', 30_000);

      expect(readFile).toHaveBeenCalledWith('/etc/hosts');
      expect(new Uint8Array(result)).toEqual(new Uint8Array(payload));
    });

    it('propagates fs errors', async () => {
      const err = Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      readFile.mockRejectedValue(err);

      await expect(readSourceBytes('/missing.json', 30_000)).rejects.toThrow('ENOENT');
    });

    it('returns a true slice (not the underlying buffer) so callers cannot mutate the cache', async () => {
      const underlying = Buffer.alloc(32, 0xff);
      const slice = underlying.subarray(8, 16);
      readFile.mockResolvedValue(slice);

      const result = await readSourceBytes('/some/path', 30_000);

      expect(result.byteLength).toBe(slice.byteLength);
      expect(new Uint8Array(result)).toEqual(new Uint8Array(slice));
    });
  });
});
