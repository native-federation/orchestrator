import type { RawRemoteEntry } from 'lib/core/1.domain/remote-entry/remote-entry.contract';
import type {
  ForProvidingRemoteEntries,
  ProvideRemoteEntryOptions,
} from 'lib/core/2.app/driving-ports/for-providing-remote-entries.port';
import { NFError } from 'lib/core/native-federation.error';
import type { ModeConfig } from 'lib/core/2.app/config/mode.contract';
import { verifyIntegrity } from 'lib/utils/integrity';
import { withCacheTag } from 'lib/utils/with-cache-tag';
import { withTimeout } from 'lib/utils/with-timeout';
import { normalizeRemoteEntry } from 'lib/core/3.adapters/remote-entry/normalize-remote-entry';

const createRemoteEntryProvider = (config: ModeConfig): ForProvidingRemoteEntries => {
  const ensureOk = (response: Response) => {
    if (!response.ok)
      return Promise.reject(new Error(`${response.status} - ${response.statusText}`));
    return response;
  };

  const formatError = (requestUrl: string) => (err: unknown) => {
    if (err instanceof NFError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw new NFError(`Fetch of '${requestUrl}' returned ${msg}`);
  };

  return {
    provide: async function (remoteEntryUrl: string, opts: ProvideRemoteEntryOptions = {}) {
      const parse = async (response: Response): Promise<RawRemoteEntry> => {
        if (!opts.integrity) return response.json() as Promise<RawRemoteEntry>;
        const bytes = await response.arrayBuffer();
        await verifyIntegrity(bytes, opts.integrity);
        return JSON.parse(new TextDecoder().decode(bytes)) as RawRemoteEntry;
      };

      const requestUrl = withCacheTag(remoteEntryUrl, opts.cacheTag);
      return withTimeout(requestUrl, config.fetchTimeoutMs, signal =>
        fetch(requestUrl, { signal })
          .then(ensureOk)
          .then(parse)
          .then(raw => normalizeRemoteEntry(raw, remoteEntryUrl, config))
          .catch(formatError(requestUrl))
      );
    },
  };
};

export { createRemoteEntryProvider };
