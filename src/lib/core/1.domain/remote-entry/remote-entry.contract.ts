import type { SharedVersionAction } from '../externals/version.contract';
import type { RemoteEntryUrl } from './manifest.contract';
import type {
  SharedInfo,
  ExposesInfo,
  FederationInfo as WireFederationInfo,
} from '@softarc/native-federation/domain';

// `builtAt` is set by dev servers only, and core's wire type doesn't have it yet.
type RawRemoteEntry = WireFederationInfo & { builtAt?: number };

// core's wire type admits any $version; past normalizeRemoteEntry's gate an entry is v5.
type FederationInfo = Omit<RawRemoteEntry, '$version'> & { $version: 'v5' };

type RemoteEntry = FederationInfo & {
  url: RemoteEntryUrl;
  // As given, for the warm match: `url` may carry a transform's rewrite.
  remoteEntryUrl: RemoteEntryUrl;
  host?: boolean;
  override?: boolean;
};

type FetchedRemoteEntry = Omit<RemoteEntry, 'remoteEntryUrl'>;

type SharedInfoActions = Record<
  string,
  {
    action: SharedVersionAction;
    override?: Record<string, string>;
  }
>;

export {
  RawRemoteEntry,
  RemoteEntry,
  FetchedRemoteEntry,
  FederationInfo,
  ExposesInfo,
  SharedInfo,
  SharedInfoActions,
};
