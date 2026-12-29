import type { RemoteName } from 'lib/core/1.domain/remote/remote-info.contract';
import type { ModeConfig } from './mode.contract';
import type { HostConfig } from './host.contract';

export function resolveCacheTag(
  config: ModeConfig & HostConfig,
  remoteName?: RemoteName | string
): string | undefined {
  if (
    config.hostRemoteEntry &&
    remoteName === config.hostRemoteEntry.name &&
    config.hostRemoteEntry.cacheTag
  ) {
    return config.hostRemoteEntry.cacheTag;
  }
  return config.profile.cacheTag;
}
