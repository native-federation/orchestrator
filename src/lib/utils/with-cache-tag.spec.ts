import { withCacheTag } from './with-cache-tag';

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
