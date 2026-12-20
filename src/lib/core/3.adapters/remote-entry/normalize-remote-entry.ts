import type {
  FederationInfo,
  FetchedRemoteEntry,
} from 'lib/core/1.domain/remote-entry/remote-entry.contract';
import type { ModeConfig } from 'lib/core/2.app/config/mode.contract';
import { NFError } from 'lib/core/native-federation.error';

const normalizeRemoteEntry = (
  raw: { $version?: string },
  remoteEntryUrl: string,
  config: ModeConfig
): FetchedRemoteEntry => {
  const v5 =
    raw.$version === 'v5' ? (raw as FederationInfo) : fromLegacy(raw, remoteEntryUrl, config);
  return { ...v5, url: remoteEntryUrl };
};

const fromLegacy = (
  raw: { $version?: string },
  remoteEntryUrl: string,
  { convertLegacyRemoteEntryFn }: ModeConfig
): FederationInfo => {
  if (raw.$version !== undefined && raw.$version !== 'v4')
    throw new NFError(
      `Remote entry '${remoteEntryUrl}' has unsupported $version '${raw.$version}'`
    );
  if (!convertLegacyRemoteEntryFn)
    throw new NFError(
      `Remote entry '${remoteEntryUrl}' is not v5; set convertLegacyRemoteEntryFn (see @softarc/native-federation-orchestrator/v4)`
    );
  return convertLegacyRemoteEntryFn(raw);
};

export { normalizeRemoteEntry };
