import type { SharedVersionAction } from '../externals/version.contract';
import type { RemoteEntryUrl } from './manifest.contract';
import type {
  DenseSharedInfo,
  ExposesInfo,
  FederationInfo as WireFederationInfo,
} from '@softarc/native-federation/domain';

type RawRemoteEntry = WireFederationInfo;

// core's wire type admits any $version; past normalizeRemoteEntry's gate an entry is v5.
type FederationInfo = Omit<WireFederationInfo, '$version'> & { $version: 'v5' };

type RemoteEntry = FederationInfo & {
  // The app's version core 4.14 writes (core #369); core's v5 FederationInfo does not declare it yet.
  version?: string;
  url: RemoteEntryUrl;
  // As given, for the warm match: `url` may carry a cacheTag or a transform's rewrite.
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
  DenseSharedInfo,
  SharedInfoActions,
};
