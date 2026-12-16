import type { SharedVersionAction } from '../externals/version.contract';
import type { RemoteEntryUrl } from './manifest.contract';
import type {
  DenseSharedInfo as WireSharedInfo,
  ExposesInfo as WireExposesInfo,
  FederationInfo as WireFederationInfo,
} from '@softarc/native-federation/domain';

type RawRemoteEntry = WireFederationInfo;

// The pinned core still publishes a `chunks` map per owner in place of `eagerChunks` and `chunkImports`.
type WithEagerChunks<T> = Omit<T, 'chunks' | 'eagerChunks'> & {
  /** Files this one imports statically, directly or not: preloaded with it. Lazy chunks are not listed. */
  eagerChunks?: readonly string[];
};
type DenseSharedInfo = WithEagerChunks<WireSharedInfo>;
type ExposesInfo = WithEagerChunks<WireExposesInfo>;

// core's wire type admits flat records and any $version; past normalizeRemoteEntry's gate an entry is v5.
type FederationInfo = Omit<
  WireFederationInfo,
  '$version' | 'shared' | 'exposes' | 'chunkImports'
> & {
  $version: 'v5';
  exposes: ExposesInfo[];
  shared: DenseSharedInfo[];
  /** Every chunk the remote's files import by a bare specifier, with its file. Absent: all are relative. */
  chunkImports?: Record<string, string>;
};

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
  FederationInfo,
  ExposesInfo,
  DenseSharedInfo,
  SharedInfoActions,
};
