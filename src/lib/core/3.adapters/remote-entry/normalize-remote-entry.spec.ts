import { normalizeRemoteEntry } from './normalize-remote-entry';
import { createModeConfig } from 'lib/core/4.config/mode/mode.config';
import type { FederationInfo } from 'lib/core/1.domain';
import type { ConvertLegacyRemoteEntry } from 'lib/core/2.app/config/mode.contract';
import { NFError } from 'lib/core/native-federation.error';

// The `$version` dispatch at the providers' output: v5 passes, a v4 or unversioned entry goes to the
// converter, anything else is refused. It reads one field and validates nothing else.
describe('normalizeRemoteEntry: the $version gate', () => {
  const URL = 'http://r0/remoteEntry.json?t=1';

  const v5 = (): FederationInfo => ({
    $version: 'v5',
    name: 'r0',
    exposes: [{ key: './x', outFileName: 'x.js' }],
    shared: [],
  });

  // Not a v4 converter: a stand-in that returns a fixed v5 entry, so the rows see only the dispatch.
  const converter = () => vi.fn<ConvertLegacyRemoteEntry>(() => ({ ...v5(), name: 'converted' }));

  // What a provider hands over: parsed JSON, of which the gate reads only `$version`.
  const raw = (json: object) => json as { $version?: string };

  const thrown = (fn: () => unknown): unknown => {
    try {
      fn();
    } catch (e) {
      return e;
    }
    throw new Error('expected a throw');
  };

  it("passes 'v5' through and does not call the converter", () => {
    const convert = converter();

    const entry = normalizeRemoteEntry(
      v5(),
      URL,
      createModeConfig({ convertLegacyRemoteEntryFn: convert })
    );

    expect(entry).toEqual({ ...v5(), url: URL });
    expect(convert).not.toHaveBeenCalled();
  });

  it('does not mutate its input', () => {
    const current = v5();
    const legacy = raw({ name: 'r0', exposes: [], shared: [] });

    normalizeRemoteEntry(current, URL, createModeConfig({}));
    normalizeRemoteEntry(
      legacy,
      URL,
      createModeConfig({ convertLegacyRemoteEntryFn: converter() })
    );

    expect(current).toEqual(v5());
    expect(legacy).toEqual({ name: 'r0', exposes: [], shared: [] });
  });

  it.each([
    ["'v4'", raw({ $version: 'v4', name: 'r0' })],
    ['a missing $version', raw({ name: 'r0' })],
  ])('throws an NFError naming the URL for %s without a converter', (_, raw) => {
    const error = thrown(() => normalizeRemoteEntry(raw, URL, createModeConfig({})));

    expect(error).toBeInstanceOf(NFError);
    expect((error as NFError).message).toContain(URL);
  });

  it.each([
    ["'v4'", raw({ $version: 'v4', name: 'r0' })],
    ['a missing $version', raw({ name: 'r0' })],
  ])('calls the converter once with the raw entry for %s', (_, raw) => {
    const convert = converter();

    const entry = normalizeRemoteEntry(
      raw,
      URL,
      createModeConfig({ convertLegacyRemoteEntryFn: convert })
    );

    expect(convert).toHaveBeenCalledTimes(1);
    expect(convert).toHaveBeenCalledWith(raw);
    expect(entry).toEqual({ ...v5(), name: 'converted', url: URL });
  });

  it.each([
    ['without a converter', undefined],
    ['with a converter', converter()],
  ])("throws an NFError naming the URL and the version for 'v6', %s", (_, convert) => {
    const error = thrown(() =>
      normalizeRemoteEntry(
        raw({ $version: 'v6', name: 'r0' }),
        URL,
        createModeConfig({ convertLegacyRemoteEntryFn: convert })
      )
    );

    expect(error).toBeInstanceOf(NFError);
    expect((error as NFError).message).toContain(URL);
    expect((error as NFError).message).toContain('v6');
    if (convert) expect(convert).not.toHaveBeenCalled();
  });

  // Core never writes `url`; a published one (or a converter's) must not redirect the scope.
  it('sets url to the URL it was fetched from, over a published or converted url', () => {
    const published = { ...v5(), url: 'http://cdn/r0/remoteEntry.json' };
    const convert = vi.fn<ConvertLegacyRemoteEntry>(
      () => ({ ...v5(), url: 'http://elsewhere/remoteEntry.json' }) as FederationInfo
    );

    expect(normalizeRemoteEntry(published, URL, createModeConfig({})).url).toBe(URL);
    expect(
      normalizeRemoteEntry(
        raw({ name: 'r0' }),
        URL,
        createModeConfig({ convertLegacyRemoteEntryFn: convert })
      ).url
    ).toBe(URL);
  });

  // The v5 path adds no defaults: core always writes `exposes` and `shared`.
  it('adds no defaults on the v5 path', () => {
    const entry = normalizeRemoteEntry(
      { $version: 'v5', name: 'r0' } as FederationInfo,
      URL,
      createModeConfig({})
    );

    expect(entry).toEqual({ $version: 'v5', name: 'r0', url: URL });
  });
});
