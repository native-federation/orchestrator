import { resolveCacheTag, withCacheTag } from './with-cache-tag';
import { mockConfig } from 'lib/testing/config.mock';

describe('withCacheTag', () => {
  it('should return the url untouched without a cacheTag', () => {
    expect(withCacheTag('http://my.service/remoteEntry.json')).toBe(
      'http://my.service/remoteEntry.json'
    );
    expect(withCacheTag('http://my.service/remoteEntry.json', '')).toBe(
      'http://my.service/remoteEntry.json'
    );
  });

  it('should append the cacheTag as a query param', () => {
    expect(withCacheTag('http://my.service/remoteEntry.json', '123abc')).toBe(
      'http://my.service/remoteEntry.json?cacheTag=123abc'
    );
  });

  it('should append to an existing query string', () => {
    expect(withCacheTag('http://my.service/remoteEntry.json?v=1', '123abc')).toBe(
      'http://my.service/remoteEntry.json?v=1&cacheTag=123abc'
    );
  });

  it('should encode the cacheTag', () => {
    expect(withCacheTag('http://my.service/remoteEntry.json', 'a b&c')).toBe(
      'http://my.service/remoteEntry.json?cacheTag=a%20b%26c'
    );
  });
});

describe('resolveCacheTag', () => {
  let config: ReturnType<typeof mockConfig>;

  beforeEach(() => {
    config = mockConfig();
  });

  it('should be undefined when no cacheTag is configured', () => {
    expect(resolveCacheTag(config, 'team/mfe1')).toBeUndefined();
    expect(resolveCacheTag(config)).toBeUndefined();
  });

  it('should use the profile cacheTag', () => {
    config.profile.cacheTag = 'profile-tag';

    expect(resolveCacheTag(config, 'team/mfe1')).toBe('profile-tag');
    expect(resolveCacheTag(config)).toBe('profile-tag');
  });

  describe('with a host remoteEntry', () => {
    beforeEach(() => {
      config.hostRemoteEntry = {
        name: 'team/host',
        url: 'http://host.service/remoteEntry.json',
        cacheTag: 'host-tag',
      };
    });

    it('should use the host cacheTag for the host remote', () => {
      expect(resolveCacheTag(config, 'team/host')).toBe('host-tag');
    });

    it('should prefer the host cacheTag over the profile cacheTag for the host remote', () => {
      config.profile.cacheTag = 'profile-tag';

      expect(resolveCacheTag(config, 'team/host')).toBe('host-tag');
    });

    it('should not use the host cacheTag for another remote', () => {
      expect(resolveCacheTag(config, 'team/mfe1')).toBeUndefined();
      expect(resolveCacheTag(config)).toBeUndefined();
    });

    it('should use the profile cacheTag for another remote', () => {
      config.profile.cacheTag = 'profile-tag';

      expect(resolveCacheTag(config, 'team/mfe1')).toBe('profile-tag');
    });

    it('should use the profile cacheTag for the host remote when the host has none', () => {
      config.hostRemoteEntry = { name: 'team/host', url: 'http://host.service/remoteEntry.json' };
      config.profile.cacheTag = 'profile-tag';

      expect(resolveCacheTag(config, 'team/host')).toBe('profile-tag');
    });
  });
});
