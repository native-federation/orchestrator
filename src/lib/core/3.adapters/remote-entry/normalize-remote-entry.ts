import type {
  DenseSharedInfo,
  RawRemoteEntry,
  RemoteEntry,
} from 'lib/core/1.domain/remote-entry/remote-entry.contract';
import type { ModeConfig } from 'lib/core/2.app/config/mode.contract';

const normalizeRemoteEntry = (
  raw: RawRemoteEntry,
  remoteEntryUrl: string,
  _config: ModeConfig
): RemoteEntry => {
  const remoteEntry = {
    ...raw,
    shared: (raw.shared ?? []) as DenseSharedInfo[],
  } as RemoteEntry;
  if (!remoteEntry.exposes) remoteEntry.exposes = [];
  if (!remoteEntry.url) remoteEntry.url = remoteEntryUrl;
  return remoteEntry;
};

export { normalizeRemoteEntry };
