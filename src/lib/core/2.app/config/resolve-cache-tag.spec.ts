import { resolveCacheTag } from './resolve-cache-tag';
import { mockConfig } from 'lib/testing/config.mock';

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
