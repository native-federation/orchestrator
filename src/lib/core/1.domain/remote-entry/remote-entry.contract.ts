import type { SharedVersionAction } from '../externals/version.contract';
import type { RemoteEntryUrl } from './manifest.contract';
import type {
  ChunkMap,
  DenseSharedInfo,
  ExposesInfo,
  FederationInfo as WireFederationInfo,
} from '@softarc/native-federation/domain';

type RawRemoteEntry = WireFederationInfo;

// next.2 still admits flat records in `shared`; normalizeRemoteEntry asserts them dense, unchecked.
type FederationInfo = Omit<WireFederationInfo, 'shared'> & { shared: DenseSharedInfo[] };

type RemoteEntry = FederationInfo & {
  url: RemoteEntryUrl;
  host?: boolean;
  override?: boolean;
};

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
  ChunkMap,
  FederationInfo,
  ExposesInfo,
  DenseSharedInfo,
  SharedInfoActions,
};
