import type { FederationManifest } from 'lib/core/1.domain';
import type { ForProvidingManifest } from 'lib/core/2.app/driving-ports/for-providing-manifest.port';
import { NFError } from 'lib/core/native-federation.error';
import type { ModeConfig } from 'lib/core/2.app/config/mode.contract';
import { verifyIntegrity } from 'lib/utils/integrity';
import { withTimeout } from 'lib/utils/with-timeout';

const createManifestProvider = (config: ModeConfig): ForProvidingManifest => {
  const ensureOk = (response: Response) => {
    if (!response.ok)
      return Promise.reject(new NFError(`${response.status} - ${response.statusText}`));
    return response;
  };

  const formatError = (manifestUrl: string) => (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    throw new NFError(`Fetch of '${manifestUrl}' returned ${msg}`);
  };

  return {
    provide: async function (
      remotesOrManifestUrl: string | FederationManifest,
      opts: { integrity?: string } = {}
    ) {
      if (typeof remotesOrManifestUrl !== 'string') return Promise.resolve(remotesOrManifestUrl);

      const parse = async (response: Response): Promise<FederationManifest> => {
        if (!opts.integrity) return response.json() as Promise<FederationManifest>;
        const bytes = await response.arrayBuffer();
        await verifyIntegrity(bytes, opts.integrity);
        return JSON.parse(new TextDecoder().decode(bytes)) as FederationManifest;
      };

      return withTimeout(remotesOrManifestUrl, config.fetchTimeoutMs, signal =>
        fetch(remotesOrManifestUrl, { signal })
          .then(ensureOk)
          .then(parse)
          .catch(formatError(remotesOrManifestUrl))
      );
    },
  };
};

export { createManifestProvider };
