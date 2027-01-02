import * as fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { NFError } from 'lib/core/native-federation.error';
import { withCacheTag } from 'lib/utils/with-cache-tag';
import { withTimeout } from 'lib/utils/with-timeout';

const isHttpUrl = (input: string): boolean =>
  input.startsWith('http://') || input.startsWith('https://');

const isFileUrl = (input: string): boolean => input.startsWith('file://');

export const readSourceBytes = async (
  input: string,
  fetchTimeoutMs: number,
  cacheTag?: string
): Promise<ArrayBuffer> => {
  if (isHttpUrl(input)) {
    const requestUrl = withCacheTag(input, cacheTag);
    return withTimeout(requestUrl, fetchTimeoutMs, async signal => {
      const response = await fetch(requestUrl, { signal });
      if (!response.ok) {
        throw new NFError(`${response.status} - ${response.statusText}`);
      }
      return response.arrayBuffer();
    });
  }

  const path = isFileUrl(input) ? fileURLToPath(input) : input;
  const buffer = await fs.readFile(path);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
};
