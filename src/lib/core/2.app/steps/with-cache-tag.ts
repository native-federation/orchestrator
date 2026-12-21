import type { RemoteName } from 'lib/core/1.domain/remote/remote-info.contract';
import type { ModeConfig } from '../config/mode.contract';
import type { HostConfig } from '../config/host.contract';

export function withCacheTag(url: string, cacheTag?: string): string {
  if (!cacheTag) return url;
  return `${url}${url.includes('?') ? '&' : '?'}cacheTag=${encodeURIComponent(cacheTag)}`;
}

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
