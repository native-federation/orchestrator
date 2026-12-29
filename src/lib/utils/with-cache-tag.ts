export function withCacheTag(url: string, cacheTag?: string): string {
  if (!cacheTag) return url;
  return `${url}${url.includes('?') ? '&' : '?'}cacheTag=${encodeURIComponent(cacheTag)}`;
}
