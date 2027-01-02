import { createGetRemoteEntries } from './get-remote-entries';
import { DrivingContract } from '../driving-ports/driving.contract';
import { ForGettingRemoteEntries } from '../driver-ports/init/for-getting-remote-entries.port';
import { mockManifest } from 'lib/testing/domain/manifest.mock';
import { NFError } from 'lib/core/native-federation.error';
import { Optional } from 'lib/utils/optional';
import { FederationManifest, RemoteInfo } from 'lib/core/1.domain';
import { FailedRemote } from 'lib/core/init-federation.contract';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import { mockRemoteInfo } from 'lib/testing/domain/remote-info/remote-info.mock';
import { mockFederationInfo_MFE2 } from 'lib/testing/domain/remote-entry/federation-info.mock';
import { normalizeRemoteEntry } from 'lib/core/3.adapters/remote-entry/normalize-remote-entry';
import {
  mockScopeUrl_HOST,
  mockScopeUrl_MFE1,
  mockScopeUrl_MFE2,
} from 'lib/testing/domain/scope-url.mock';
import {
  mockRemoteEntry_HOST,
  mockRemoteEntry_MFE1,
  mockRemoteEntry_MFE2,
} from 'lib/testing/domain/remote-entry/remote-entry.mock';

const thrown = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('expected a throw');
};

describe('createGetRemoteEntries', () => {
  let getRemoteEntries: ForGettingRemoteEntries;
  let config: any;
  let adapters: DrivingContract;

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();

    adapters.remoteInfoRepo.tryGet = vi.fn(_ => {
      return Optional.empty<RemoteInfo>();
    });

    adapters.remoteEntryProvider.provide = vi.fn((url: string) => {
      if (url.startsWith(mockScopeUrl_MFE1())) {
        return Promise.resolve(mockRemoteEntry_MFE1());
      }
      if (url.startsWith(mockScopeUrl_MFE2())) {
        return Promise.resolve(mockRemoteEntry_MFE2());
      }
      return Promise.reject(new NFError(`Fetch of '${url}' returned 404 Not Found`));
    });

    getRemoteEntries = createGetRemoteEntries(config, adapters);
  });

  describe('fetching remote entries', () => {
    it('should fetch remote entries when given a manifest', async () => {
      const actual = await getRemoteEntries(mockManifest());

      expect(adapters.manifestProvider.provide).toHaveBeenCalledWith(mockManifest());
      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1()}remoteEntry.json`,
        {}
      );
      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE2()}remoteEntry.json`,
        {}
      );

      expect(actual).toEqual([mockRemoteEntry_MFE1(), mockRemoteEntry_MFE2()]);
    });

    it('should use empty manifest when no argument is provided', async () => {
      await getRemoteEntries(undefined as any);
      expect(adapters.manifestProvider.provide).toHaveBeenCalledWith({});
    });

    it('should log debug messages when remotes are fetched', async () => {
      await getRemoteEntries(mockManifest());

      expect(config.log.debug).toHaveBeenNthCalledWith(
        1,
        1,
        `Fetched 'team/mfe1' from 'http://my.service/mfe1/remoteEntry.json', exposing: [{"key":"./wc-comp-a","outFileName":"component-a.js"}]`
      );

      expect(config.log.debug).toHaveBeenNthCalledWith(
        2,
        1,
        `Fetched 'team/mfe2' from 'http://my.service/mfe2/remoteEntry.json', exposing: [{"key":"./wc-comp-b","outFileName":"component-b.js"},{"key":"./wc-comp-c","outFileName":"component-c.js"}]`
      );
    });

    it('should fetch manifest from URL when given a string', async () => {
      const manifestUrl = 'http://my.service/manifest.json';

      const actual = await getRemoteEntries(manifestUrl);

      expect(adapters.manifestProvider.provide).toHaveBeenCalledWith(manifestUrl);

      expect(actual).toEqual([mockRemoteEntry_MFE1(), mockRemoteEntry_MFE2()]);
    });

    it('should fetch the remotes with the profile cacheTag', async () => {
      config.profile.cacheTag = '123abc';

      await getRemoteEntries(mockManifest());

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1()}remoteEntry.json`,
        { cacheTag: '123abc' }
      );
      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE2()}remoteEntry.json`,
        { cacheTag: '123abc' }
      );
    });
  });

  describe('inclusion of host remoteEntry', () => {
    beforeEach(() => {
      adapters.remoteEntryProvider.provide = vi.fn((url: string) => {
        if (url.startsWith(`${mockScopeUrl_HOST()}remoteEntry.json`)) {
          return Promise.resolve(mockRemoteEntry_HOST());
        }
        if (url.startsWith(`${mockScopeUrl_MFE1()}remoteEntry.json`)) {
          return Promise.resolve(mockRemoteEntry_MFE1());
        }
        if (url.startsWith(`${mockScopeUrl_MFE2()}remoteEntry.json`)) {
          return Promise.resolve(mockRemoteEntry_MFE2());
        }
        return Promise.reject(new NFError(`Fetch of '${url}' returned 404 Not Found`));
      });
    });

    it('should process hostRemoteEntry if defined in config', async () => {
      config.hostRemoteEntry = {
        name: 'team/host',
        url: `${mockScopeUrl_HOST()}remoteEntry.json`,
      };
      const actual = await getRemoteEntries(mockManifest());

      expect(actual).toEqual([
        mockRemoteEntry_MFE1(),
        mockRemoteEntry_MFE2(),
        mockRemoteEntry_HOST(),
      ]);
      expect(actual[0]!.host).toBeUndefined();
      expect(actual[1]!.host).toBeUndefined();
      expect(actual[2]!.host).toBe(true);
    });

    it('should add a cacheTag if defined in config', async () => {
      config.hostRemoteEntry = {
        name: 'team/host',
        url: `${mockScopeUrl_HOST()}remoteEntry.json`,
        cacheTag: '123abc',
      };
      const actual = await getRemoteEntries(mockManifest());

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_HOST()}remoteEntry.json`,
        { cacheTag: '123abc' }
      );

      expect(actual).toEqual([
        mockRemoteEntry_MFE1(),
        mockRemoteEntry_MFE2(),
        mockRemoteEntry_HOST(),
      ]);
    });

    it('should not duplicate cacheTag when both host and profile cacheTag are set', async () => {
      config.hostRemoteEntry = {
        name: 'team/host',
        url: `${mockScopeUrl_HOST()}remoteEntry.json`,
        cacheTag: 'host-tag',
      };
      config.profile.cacheTag = 'profile-tag';

      await getRemoteEntries(mockManifest());

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_HOST()}remoteEntry.json`,
        { cacheTag: 'host-tag' }
      );
      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1()}remoteEntry.json`,
        { cacheTag: 'profile-tag' }
      );
    });

    // The host cacheTag only busts the host's own remoteEntry, it is not a fallback for the other remotes.
    it('should not add the host cacheTag to the other remotes without a profile cacheTag', async () => {
      config.hostRemoteEntry = {
        name: 'team/host',
        url: `${mockScopeUrl_HOST()}remoteEntry.json`,
        cacheTag: 'host-tag',
      };

      await getRemoteEntries(mockManifest());

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_HOST()}remoteEntry.json`,
        { cacheTag: 'host-tag' }
      );
      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1()}remoteEntry.json`,
        {}
      );
      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE2()}remoteEntry.json`,
        {}
      );
    });

    it('should rename host remoteName to config defined name', async () => {
      config.hostRemoteEntry = {
        name: 'newHostName',
        url: `${mockScopeUrl_HOST()}remoteEntry.json`,
      };
      const actual = await getRemoteEntries({});

      expect(actual).toEqual([{ ...mockRemoteEntry_HOST(), name: 'newHostName' }]);
    });
  });

  describe('handling existing remotes', () => {
    it('should override fetching remotes that exist in the repository when enabled in config (not same-url)', async () => {
      config.profile.overrideCachedRemotes = 'always';
      config.profile.overrideCachedRemotesIfURLMatches = false;

      // Setup storage to contain one of the remotes
      adapters.remoteInfoRepo.tryGet = vi
        .fn()
        .mockImplementation(_ => Optional.of(mockRemoteInfo(mockScopeUrl_MFE1({ folder: 'v1' }))));

      const actual = await getRemoteEntries({
        'team/mfe1': `${mockScopeUrl_MFE1({ folder: 'v2', file: 'remoteEntry.json' })}`,
      });

      expect(actual).toEqual([
        {
          ...mockRemoteEntry_MFE1(),
          remoteEntryUrl: mockScopeUrl_MFE1({ folder: 'v2', file: 'remoteEntry.json' }),
          override: true,
        },
      ]);
      expect(config.log.debug).toHaveBeenCalledWith(
        1,
        `Overriding existing remote 'team/mfe1' with '${mockScopeUrl_MFE1({ folder: 'v2', file: 'remoteEntry.json' })}'.`
      );
      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1({ folder: 'v2', file: 'remoteEntry.json' })}`,
        {}
      );
    });

    it('should skip fetching remotes that exist in the repository when disabled in config (same-url)', async () => {
      config.profile.overrideCachedRemotes = 'always';
      config.profile.overrideCachedRemotesIfURLMatches = false;

      // Setup storage to contain one of the remotes
      adapters.remoteInfoRepo.tryGet = vi
        .fn()
        .mockImplementation(_ => Optional.of(mockRemoteInfo(mockScopeUrl_MFE1({ folder: 'v1' }))));

      const actual = await getRemoteEntries({
        'team/mfe1': `${mockScopeUrl_MFE1({ folder: 'v1', file: 'remoteEntry.json' })}`,
      });

      expect(actual).toEqual([]);
      expect(config.log.debug).toHaveBeenCalledWith(
        1,
        `Found remote 'team/mfe1' in storage, omitting fetch.`
      );
      expect(adapters.remoteEntryProvider.provide).not.toHaveBeenCalled();
    });

    it('should skip fetching remotes that exist in the repository when override "never" in config', async () => {
      config.profile.overrideCachedRemotes = 'never';
      config.profile.overrideCachedRemotesIfURLMatches = true;

      // Setup storage to contain one of the remotes
      adapters.remoteInfoRepo.tryGet = vi
        .fn()
        .mockImplementation(_ => Optional.of(mockRemoteInfo(mockScopeUrl_MFE1({ folder: 'v1' }))));

      const actual = await getRemoteEntries({
        'team/mfe1': `${mockScopeUrl_MFE1({ folder: 'v2', file: 'remoteEntry.json' })}`,
      });

      expect(actual).toEqual([]);
      expect(config.log.debug).toHaveBeenCalledWith(
        1,
        `Found remote 'team/mfe1' in storage, omitting fetch.`
      );
    });

    it('should override fetching remotes that exist in the repository when override "init-only" in config', async () => {
      config.profile.overrideCachedRemotes = 'init-only';
      config.profile.overrideCachedRemotesIfURLMatches = true;

      // Setup storage to contain one of the remotes
      adapters.remoteInfoRepo.tryGet = vi
        .fn()
        .mockImplementation(_ => Optional.of(mockRemoteInfo(mockScopeUrl_MFE1({ folder: 'v1' }))));

      const actual = await getRemoteEntries({
        'team/mfe1': `${mockScopeUrl_MFE1({ folder: 'v2', file: 'remoteEntry.json' })}`,
      });

      expect(actual).toEqual([
        {
          ...mockRemoteEntry_MFE1(),
          remoteEntryUrl: mockScopeUrl_MFE1({ folder: 'v2', file: 'remoteEntry.json' }),
          override: true,
        },
      ]);
      expect(config.log.debug).toHaveBeenCalledWith(
        1,
        `Overriding existing remote 'team/mfe1' with '${mockScopeUrl_MFE1({ folder: 'v2', file: 'remoteEntry.json' })}'.`
      );
      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1({ folder: 'v2', file: 'remoteEntry.json' })}`,
        {}
      );
    });
  });

  describe('dropping remotes the manifest does not list (profile.mergeManifests: false)', () => {
    beforeEach(() => {
      config.profile.mergeManifests = false;
    });

    const stored = (remotes: Record<string, string>) => {
      adapters.remoteInfoRepo.getAll = vi.fn(() =>
        Object.fromEntries(
          Object.entries(remotes).map(([name, scopeUrl]) => [name, mockRemoteInfo(scopeUrl)])
        )
      );
      adapters.remoteInfoRepo.tryGet = vi.fn(name =>
        Optional.of(name in remotes ? mockRemoteInfo(remotes[name]!) : undefined)
      ) as any;
    };

    const expectEvicted = (names: string[]) => {
      expect(vi.mocked(adapters.remoteInfoRepo.remove).mock.calls.map(([n]) => n)).toEqual(names);
      expect(vi.mocked(adapters.scopedExternalsRepo.remove).mock.calls.map(([n]) => n)).toEqual(
        names
      );
      if (names.length === 0)
        expect(adapters.sharedExternalsRepo.removeFromAllScopes).not.toHaveBeenCalled();
      else
        expect(adapters.sharedExternalsRepo.removeFromAllScopes).toHaveBeenCalledWith(
          new Set(names)
        );
    };

    it('should drop a stored remote the manifest no longer lists', async () => {
      stored({ 'team/mfe1': mockScopeUrl_MFE1(), 'team/mfe2': mockScopeUrl_MFE2() });

      const actual = await getRemoteEntries({
        'team/mfe2': `${mockScopeUrl_MFE2()}remoteEntry.json`,
      });

      expectEvicted(['team/mfe1']);
      expect(actual).toEqual([]);
      expect(config.log.debug).toHaveBeenCalledWith(
        1,
        `Removing stored remotes the manifest doesn't list: team/mfe1.`
      );
    });

    // Pages may each pass their own manifest, and storage merges them on purpose.
    it('should neither read nor drop stored remotes when merging manifests', async () => {
      config.profile.mergeManifests = true;
      stored({ 'team/mfe1': mockScopeUrl_MFE1(), 'team/mfe2': mockScopeUrl_MFE2() });

      await getRemoteEntries({ 'team/mfe2': `${mockScopeUrl_MFE2()}remoteEntry.json` });

      expect(adapters.remoteInfoRepo.getAll).not.toHaveBeenCalled();
      expectEvicted([]);
    });

    it('should drop nothing when the manifest lists every stored remote', async () => {
      stored({ 'team/mfe1': mockScopeUrl_MFE1() });

      await getRemoteEntries(mockManifest());

      expectEvicted([]);
    });

    it('should keep the host, which the manifest does not list itself', async () => {
      config.hostRemoteEntry = { name: 'team/host', url: `${mockScopeUrl_HOST()}remoteEntry.json` };
      stored({ 'team/host': mockScopeUrl_HOST(), 'team/mfe1': mockScopeUrl_MFE1() });

      await getRemoteEntries({});

      expectEvicted(['team/mfe1']);
    });

    // prepareRemoteEntry stores a remote under its fetched name when it differs from the manifest key, so only its
    // stored entry URL can keep it. Only `getAll` feeds `isListed`, and it holds a form `<scope>remoteEntry.json`
    // doesn't rebuild.
    it('should keep a remote stored under another name than its manifest key', async () => {
      const listed = mockScopeUrl_MFE1({ file: 'entry.json?v=1' });
      stored({ 'team/mfe1': mockScopeUrl_MFE1() });
      vi.mocked(adapters.remoteInfoRepo.getAll).mockReturnValue({
        'team/mfe1': { ...mockRemoteInfo(mockScopeUrl_MFE1()), remoteEntryUrl: listed },
      });

      await getRemoteEntries({ 'other/name': listed });

      expectEvicted([]);
    });

    it('should keep a listed remote whose fetch fails', async () => {
      config.profile.overrideCachedRemotesIfURLMatches = true;
      stored({ 'team/mfe1': mockScopeUrl_MFE1() });
      adapters.remoteEntryProvider.provide = vi.fn(() => Promise.reject(new NFError('404')));

      await getRemoteEntries({ 'team/mfe1': `${mockScopeUrl_MFE1()}remoteEntry.json` });

      expectEvicted([]);
    });

    // Storage is written by commit-changes only, so a later failing step persists no drop.
    it('should not commit any repository', async () => {
      stored({ 'team/mfe1': mockScopeUrl_MFE1() });

      await getRemoteEntries({});

      expectEvicted(['team/mfe1']);
      expect(adapters.cache.commit).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('should handle failed remote fetch in non-strict mode', async () => {
      config.strict.strictRemoteEntry = false;
      adapters.remoteEntryProvider.provide = vi.fn(url => {
        if (url === `${mockScopeUrl_MFE1()}remoteEntry.json`) {
          return Promise.resolve(mockRemoteEntry_MFE1());
        }

        // remote 2
        return Promise.reject(new NFError(`Failed to fetch remoteEntry from ${url}`));
      });

      const actual = await getRemoteEntries(mockManifest());

      expect(actual).toEqual([mockRemoteEntry_MFE1()]);

      expect(config.log.warn).toHaveBeenCalledWith(
        1,
        "Could not fetch remote 'team/mfe2'. skipping init.",
        expect.any(NFError)
      );
    });

    it('should throw error when remote fetch fails in strict mode', async () => {
      config.strict.strictRemoteEntry = true;
      const fetchError = new NFError(
        `Failed to fetch remoteEntry from ${mockScopeUrl_MFE1()}remoteEntry.json`
      );

      adapters.remoteEntryProvider.provide = vi.fn(url => {
        if (url === `${mockScopeUrl_MFE2()}remoteEntry.json`) {
          return Promise.resolve(mockRemoteEntry_MFE2());
        }
        return Promise.reject(fetchError);
      });

      // toEqual compares `cause`: with the default noop logger it is the only place a strict host sees why.
      await expect(getRemoteEntries(mockManifest())).rejects.toEqual(
        new NFError("Could not fetch remote 'team/mfe1'", fetchError)
      );

      expect(config.log.error).toHaveBeenCalledWith(
        1,
        "Could not fetch remote 'team/mfe1'.",
        expect.any(NFError)
      );
    });

    describe('reporting a failed remote', () => {
      const urlOf = (scopeUrl: string) => `${scopeUrl}remoteEntry.json`;
      const mfe3 = 'http://my.service/mfe3/remoteEntry.json';

      const failuresOf = async (manifest: FederationManifest) => {
        const onFailure = vi.fn<(failed: FailedRemote) => void>();
        await getRemoteEntries(manifest, onFailure);
        return onFailure.mock.calls.map(([failed]) => failed);
      };

      it('reports it as the manifest lists it, with the error the warning logs', async () => {
        const failures = await failuresOf({
          ...mockManifest(),
          'team/mfe3': { url: mfe3, integrity: 'sha384-AAA' },
        });

        const error = new NFError(`Fetch of '${mfe3}' returned 404 Not Found`);
        expect(failures).toStrictEqual([
          { name: 'team/mfe3', url: mfe3, integrity: 'sha384-AAA', error },
        ]);
        expect(config.log.warn.mock.calls[0][2]).toBe(failures[0]!.error);
      });

      // With the tag in it, a retry by this url would be tagged twice.
      it('leaves the cacheTag out of the url', async () => {
        config.profile.cacheTag = '123abc';

        const failures = await failuresOf({ 'team/mfe3': mfe3 });

        expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(mfe3, {
          cacheTag: '123abc',
        });
        expect(failures.map(({ url }) => url)).toEqual([mfe3]);
      });

      it('marks the host entry, and no other', async () => {
        config.hostRemoteEntry = { name: 'team/host', url: urlOf(mockScopeUrl_HOST()) };

        const failures = await failuresOf({ 'team/mfe3': mfe3 });

        expect(failures.map(({ name, host }) => [name, host])).toEqual([
          ['team/mfe3', undefined],
          ['team/host', true],
        ]);
      });

      it('reports a stored remote whose new url fails', async () => {
        adapters.remoteInfoRepo.tryGet = vi.fn(() =>
          Optional.of(mockRemoteInfo(mockScopeUrl_MFE1()))
        );

        const failures = await failuresOf({ 'team/mfe1': mfe3 });

        expect(failures.map(({ name, url }) => [name, url])).toEqual([['team/mfe1', mfe3]]);
      });

      // Only a custom provider can: ours reject with an NFError.
      it('wraps a reason that is no Error', async () => {
        adapters.remoteEntryProvider.provide = vi.fn(() => Promise.reject('offline'));

        const [failed] = await failuresOf({ 'team/mfe3': mfe3 });

        expect(failed!.error).toEqual(new NFError('offline'));
      });
    });

    // An old remote with no converter set: the provider's gate throws and the existing policy applies.
    describe('an unconverted old remote', () => {
      const { $version: _, ...v4 } = mockFederationInfo_MFE2();
      const legacy = v4 as { $version?: string };
      const gateError = () =>
        thrown(() =>
          normalizeRemoteEntry(legacy, `${mockScopeUrl_MFE2()}remoteEntry.json`, config)
        );

      beforeEach(() => {
        adapters.remoteEntryProvider.provide = vi.fn(async (url: string) =>
          url.startsWith(mockScopeUrl_MFE1())
            ? mockRemoteEntry_MFE1()
            : normalizeRemoteEntry(legacy, url, config)
        );
      });

      it('is skipped with the fetch warning when strictRemoteEntry is false', async () => {
        config.strict.strictRemoteEntry = false;

        await expect(getRemoteEntries(mockManifest())).resolves.toEqual([mockRemoteEntry_MFE1()]);

        expect(config.log.warn).toHaveBeenCalledWith(
          1,
          "Could not fetch remote 'team/mfe2'. skipping init.",
          gateError()
        );
      });

      it('throws when strictRemoteEntry is true', async () => {
        config.strict.strictRemoteEntry = true;

        await expect(getRemoteEntries(mockManifest())).rejects.toEqual(
          new NFError("Could not fetch remote 'team/mfe2'", gateError() as NFError)
        );
      });
    });

    it('should throw error when manifest provider fails', async () => {
      adapters.manifestProvider.provide = vi.fn().mockRejectedValue(new NFError('404 - Not Found'));

      await expect(getRemoteEntries('http://bad.manifest.url')).rejects.toEqual(
        new NFError('Failed to fetch manifest', new NFError('404 - Not Found'))
      );

      expect(config.log.error).toHaveBeenCalledWith(
        1,
        'Could not fetch manifest.',
        expect.any(NFError)
      );
    });

    it('should warn when remote entry name does not match requested name', async () => {
      const manifestWithBadEntryName = {
        'bad-mfe-name': `${mockScopeUrl_MFE1()}remoteEntry.json`,
      };

      await getRemoteEntries(manifestWithBadEntryName);

      expect(config.log.warn).toHaveBeenCalledWith(
        1,
        "Fetched remote 'team/mfe1' does not match requested 'bad-mfe-name'. Omitting expected name."
      );
    });

    it('should throw an error when remote entry name does not match requested name on strict mode', () => {
      config.strict.strictRemoteEntry = true;
      const manifestWithBadEntryName = {
        'bad-mfe-name': `${mockScopeUrl_MFE1()}remoteEntry.json`,
      };

      expect(getRemoteEntries(manifestWithBadEntryName)).rejects.toEqual(
        new NFError("Could not fetch remote 'bad-mfe-name'")
      );
    });
  });

  describe('integrity', () => {
    it('should accept manifest entries in object form with integrity', async () => {
      await getRemoteEntries({
        'team/mfe1': {
          url: `${mockScopeUrl_MFE1()}remoteEntry.json`,
          integrity: 'sha384-AAA',
        },
      });

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1()}remoteEntry.json`,
        { integrity: 'sha384-AAA' }
      );
    });

    it('should pass no integrity when the manifest entry has none', async () => {
      await getRemoteEntries({
        'team/mfe1': `${mockScopeUrl_MFE1()}remoteEntry.json`,
      });

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1()}remoteEntry.json`,
        {}
      );
    });

    it('should pass manifestIntegrity to the manifest provider when configured', async () => {
      config.manifestIntegrity = 'sha384-MAN';

      await getRemoteEntries('http://host/manifest.json');

      expect(adapters.manifestProvider.provide).toHaveBeenCalledWith('http://host/manifest.json', {
        integrity: 'sha384-MAN',
      });
    });

    it('should propagate hostRemoteEntry integrity to the provider', async () => {
      config.hostRemoteEntry = {
        name: 'team/host',
        url: `${mockScopeUrl_HOST()}remoteEntry.json`,
        integrity: 'sha384-HOST',
      };
      adapters.remoteEntryProvider.provide = vi.fn((url: string) => {
        if (url.startsWith(`${mockScopeUrl_HOST()}remoteEntry.json`)) {
          return Promise.resolve(mockRemoteEntry_HOST());
        }
        return Promise.reject(new NFError(`Fetch of '${url}' returned 404`));
      });

      await getRemoteEntries({});

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_HOST()}remoteEntry.json`,
        { integrity: 'sha384-HOST' }
      );
    });
  });

  it('should watch the builds of a remote from the build it loaded', async () => {
    config.sse = true;
    adapters.remoteEntryProvider.provide = vi.fn(() =>
      Promise.resolve({
        ...mockRemoteEntry_MFE1(),
        buildNotificationsEndpoint: '/@angular-architects/native-federation:build-notifications',
        builtAt: 5,
      })
    );

    await getRemoteEntries(mockManifest());

    expect(adapters.sse.watchRemoteBuilds).toHaveBeenCalledWith(
      `${mockScopeUrl_MFE1()}@angular-architects/native-federation:build-notifications`,
      5
    );
  });
});
