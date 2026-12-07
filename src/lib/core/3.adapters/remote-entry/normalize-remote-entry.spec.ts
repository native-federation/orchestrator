import { normalizeRemoteEntry } from './normalize-remote-entry';
import { createModeConfig } from 'lib/core/4.config/mode/mode.config';
import type { RawRemoteEntry } from 'lib/core/1.domain';

// The defaults a v5 remoteEntry may leave out; `$version` and the legacy shapes are not this layer's yet.
describe('normalizeRemoteEntry: defaults', () => {
  const URL = 'http://r0/remoteEntry.json';
  const normalize = (raw: Partial<RawRemoteEntry> & { url?: string }) =>
    normalizeRemoteEntry({ name: 'r0', ...raw } as RawRemoteEntry, URL, createModeConfig({}));

  it('defaults an absent shared to an empty list', () => {
    expect(normalize({ exposes: [] }).shared).toEqual([]);
  });

  it('defaults absent exposes to an empty list', () => {
    expect(normalize({ shared: [] }).exposes).toEqual([]);
  });

  it('defaults an absent url to the URL it was fetched from', () => {
    expect(normalize({ exposes: [], shared: [] }).url).toBe(URL);
  });

  it('keeps a url the remoteEntry carries', () => {
    expect(normalize({ exposes: [], shared: [], url: 'http://cdn/r0/remoteEntry.json' }).url).toBe(
      'http://cdn/r0/remoteEntry.json'
    );
  });
});
