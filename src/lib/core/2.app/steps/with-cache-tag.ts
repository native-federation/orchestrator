import type { RemoteName } from 'lib/core/1.domain/remote/remote-info.contract';
import type { ModeConfig } from '../config/mode.contract';
import type { HostConfig } from '../config/host.contract';

// The adapter's `cacheTag` option only reaches `hostRemoteEntry`, so the other remotes fall back to it.
function resolveCacheTag(
  config: ModeConfig & HostConfig,
  remoteName?: RemoteName
): string | undefined {
  const host = config.hostRemoteEntry || undefined;
  if (host && remoteName === host.name) return host.cacheTag || config.profile.cacheTag;
  return config.profile.cacheTag || host?.cacheTag;
}

export function withCacheTag(
  config: ModeConfig & HostConfig,
  url: string,
  remoteName?: RemoteName
): string {
  const cacheTag = resolveCacheTag(config, remoteName);
  if (!cacheTag) return url;
  return `${url}${url.includes('?') ? '&' : '?'}cacheTag=${cacheTag}`;
}
