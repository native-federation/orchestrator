import { createGetRemoteEntry } from './get-remote-entry';
import { DrivingContract } from '../driving-ports/driving.contract';
import { ForGettingRemoteEntry } from 'lib/core/2.app/driver-ports/init/for-getting-remote-entry.port';
import { Optional } from 'lib/utils/optional';
import { mockConfig } from 'lib/testing/config.mock';
import { mockAdapters } from 'lib/testing/adapters.mock';
import { NFError } from 'lib/core/native-federation.error';
import { mockRemoteEntry_MFE1 } from 'lib/testing/domain/remote-entry/remote-entry.mock';
import { mockScopeUrl_MFE1 } from 'lib/testing/domain/scope-url.mock';
import { mockFederationInfo_MFE1 } from 'lib/testing/domain/remote-entry/federation-info.mock';
import { normalizeRemoteEntry } from 'lib/core/3.adapters/remote-entry/normalize-remote-entry';
import { RemoteInfo } from 'lib/core/1.domain';

describe('createGetRemoteEntry', () => {
  let getRemoteEntry: ForGettingRemoteEntry;
  let config: any;
  let adapters: Pick<DrivingContract, 'remoteEntryProvider' | 'remoteInfoRepo' | 'sse'>;

  beforeEach(() => {
    config = mockConfig();
    adapters = mockAdapters();

    adapters.remoteInfoRepo.tryGet = vi.fn(() => Optional.empty<RemoteInfo>());
    adapters.remoteInfoRepo.getAll = vi.fn(() => ({}));

    getRemoteEntry = createGetRemoteEntry(config, adapters);

    adapters.remoteEntryProvider.provide = vi.fn((url: string) => {
      if (url.startsWith(mockScopeUrl_MFE1())) {
        return Promise.resolve({ ...mockRemoteEntry_MFE1(), url });
      }
      return Promise.reject(new NFError(`Fetch of '${url}' returned 404 Not Found`));
    });
  });

  describe('fetching remote entry', () => {
    it('should fetch the given remoteEntry', async () => {
      const result = await getRemoteEntry(`${mockScopeUrl_MFE1()}remoteEntry.json`, 'team/mfe1');

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        mockScopeUrl_MFE1({ file: 'remoteEntry.json' }),
        {}
      );

      expect(result.get()).toEqual(mockRemoteEntry_MFE1());
    });

    describe('cacheTag', () => {
      const entryUrl = `${mockScopeUrl_MFE1()}remoteEntry.json`;

      it('should fetch with the profile cacheTag', async () => {
        config.profile.cacheTag = 'profile-tag';

        await getRemoteEntry(entryUrl, 'team/mfe1');

        expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(`${entryUrl}`, {
          cacheTag: 'profile-tag',
        });
      });

      it('should fetch with the profile cacheTag when the remote is given without a name', async () => {
        config.profile.cacheTag = 'profile-tag';

        await getRemoteEntry(entryUrl);

        expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(`${entryUrl}`, {
          cacheTag: 'profile-tag',
        });
      });

      it('should fetch with the host cacheTag when the remote is the host', async () => {
        config.profile.cacheTag = 'profile-tag';
        config.hostRemoteEntry = { name: 'team/mfe1', url: entryUrl, cacheTag: 'host-tag' };

        await getRemoteEntry(entryUrl, 'team/mfe1');

        expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(`${entryUrl}`, {
          cacheTag: 'host-tag',
        });
      });

      it('should not add the host cacheTag to another remote', async () => {
        config.hostRemoteEntry = {
          name: 'team/host',
          url: 'http://host.service/remoteEntry.json',
          cacheTag: 'host-tag',
        };

        await getRemoteEntry(entryUrl, 'team/mfe1');

        expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(entryUrl, {});
      });

      it('should pass integrity along with the cacheTag', async () => {
        config.profile.cacheTag = 'profile-tag';

        await getRemoteEntry(entryUrl, { name: 'team/mfe1', integrity: 'sha384-AAA' });

        expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(`${entryUrl}`, {
          integrity: 'sha384-AAA',
          cacheTag: 'profile-tag',
        });
      });
    });

    it('should throw error if remoteEntryProvider fails', async () => {
      const fetchError = new Error('Fetch error');
      adapters.remoteEntryProvider.provide = vi.fn().mockRejectedValue(fetchError);

      // toEqual compares `cause`: with the default noop logger it is the only place a strict host sees why.
      await expect(
        getRemoteEntry(mockScopeUrl_MFE1({ file: 'remoteEntry.json' }), 'team/mfe1')
      ).rejects.toEqual(new NFError('[team/mfe1] Could not fetch remoteEntry.', fetchError));
    });

    // An old remote with no converter set: the provider's gate throws and the dynamic path rejects.
    it('should reject an unconverted old remote', async () => {
      const url = mockScopeUrl_MFE1({ file: 'remoteEntry.json' });
      const { $version: _, ...v4 } = mockFederationInfo_MFE1();
      const legacy = v4 as { $version?: string };
      let gateError: unknown;
      adapters.remoteEntryProvider.provide = vi.fn(async (u: string) => {
        try {
          return normalizeRemoteEntry(legacy, u, config);
        } catch (e) {
          gateError = e;
          throw e;
        }
      });

      await expect(getRemoteEntry(url, 'team/mfe1')).rejects.toEqual(
        new NFError('[team/mfe1] Could not fetch remoteEntry.', gateError as NFError)
      );
      expect(gateError).toBeInstanceOf(NFError);
    });

    it('should log a warning if fetched remote name does not match requested name', async () => {
      const result = await getRemoteEntry(
        mockScopeUrl_MFE1({ file: 'remoteEntry.json' }),
        'team/mfe2'
      );

      expect(config.log.warn).toHaveBeenCalledWith(
        7,
        `Fetched remote 'team/mfe1' does not match requested 'team/mfe2'. Omitting expected name.`
      );

      expect(result.isPresent()).toBe(true);
      expect(result.get()!.name).toBe('team/mfe1');
      expect(result.get()!.url).toBe(mockScopeUrl_MFE1({ file: 'remoteEntry.json' }));
    });

    it('should reject if fetched remote name does not match requested name on strict mode', async () => {
      config.strict.strictRemoteEntry = true;
      await expect(
        getRemoteEntry(mockScopeUrl_MFE1({ file: 'remoteEntry.json' }), 'team/mfe2')
      ).rejects.toThrow('Could not fetch remoteEntry.');

      expect(config.log.error).toHaveBeenCalledWith(
        7,
        "Fetched remote 'team/mfe1' does not match requested 'team/mfe2'."
      );
      expect(config.log.error).toHaveBeenCalledWith(
        7,
        '[team/mfe2] Could not fetch remoteEntry from http://my.service/mfe1/remoteEntry.json.',
        new NFError('Could not fetch remote entry')
      );
    });
  });

  // The committed import map cannot drop a remote's imports, so a dynamic init never replaces a known remote,
  // whatever overrideCachedRemotes says: that setting only applies to initFederation.
  describe('a remote that is already initialized', () => {
    const url = (folder: string) => mockScopeUrl_MFE1({ folder, file: 'remoteEntry.json' });
    // Stored with a query, so only the URL as listed matches: `<scope>remoteEntry.json` is another URL.
    const listed = mockScopeUrl_MFE1({ folder: 'v1', file: 'remoteEntry.json?v=1' });
    const ignored = (other: string) =>
      `[team/mfe1] Already initialized from '${listed}', ignoring '${other}'.`;
    const others = [
      { other: url('v2'), form: 'another URL' },
      { other: url('v1'), form: 'its URL without the query' },
    ];

    beforeEach(() => {
      const info: RemoteInfo = {
        remoteEntryUrl: listed,
        scopeUrl: mockScopeUrl_MFE1({ folder: 'v1' }),
        exposes: [],
      };
      adapters.remoteInfoRepo.contains = vi.fn(name => name === 'team/mfe1');
      adapters.remoteInfoRepo.tryGet = vi.fn((name: string) =>
        name === 'team/mfe1' ? Optional.of(info) : Optional.empty<RemoteInfo>()
      );
      adapters.remoteInfoRepo.getAll = vi.fn(() => ({ 'team/mfe1': info }));
    });

    const settings = [
      { overrideCachedRemotes: 'never', overrideCachedRemotesIfURLMatches: false },
      { overrideCachedRemotes: 'init-only', overrideCachedRemotesIfURLMatches: false },
      { overrideCachedRemotes: 'always', overrideCachedRemotesIfURLMatches: false },
      { overrideCachedRemotes: 'always', overrideCachedRemotesIfURLMatches: true },
    ] as const;
    const refs = [
      { ref: 'team/mfe1', label: 'its name' },
      { ref: undefined, label: 'no ref' },
      { ref: { integrity: 'sha384-AAA' }, label: 'an integrity-only ref' },
    ];

    // A repeated load is the lazy-route pattern, not an attempt to replace the remote: no fetch, no warning.
    describe.each(settings)('under %o', profile => {
      beforeEach(() => Object.assign(config.profile, profile));

      it.each(refs)(
        'should omit the fetch of the URL it is initialized from given $label',
        async ({ ref }) => {
          const result = await getRemoteEntry(listed, ref);

          expect(adapters.remoteEntryProvider.provide).not.toHaveBeenCalled();
          expect(result.isPresent()).toBe(false);
          expect(config.log.warn).not.toHaveBeenCalled();
          expect(config.log.debug).toHaveBeenCalledWith(
            7,
            `Found remote 'team/mfe1' at '${listed}' in storage, omitting fetch.`
          );
        }
      );

      it.each(others)(
        'should warn and omit $form requested by its name, without fetching it',
        async ({ other }) => {
          const result = await getRemoteEntry(other, 'team/mfe1');

          expect(adapters.remoteEntryProvider.provide).not.toHaveBeenCalled();
          expect(result.isPresent()).toBe(false);
          expect(config.log.warn).toHaveBeenCalledWith(7, ignored(other));
        }
      );

      // Without its name the remote is only known once its entry is fetched.
      it.each(refs.slice(1).flatMap(ref => others.map(other => ({ ...ref, ...other }))))(
        'should warn and omit $form given $label',
        async ({ ref, other }) => {
          const result = await getRemoteEntry(other, ref);

          expect(adapters.remoteEntryProvider.provide).toHaveBeenCalled();
          expect(result.isPresent()).toBe(false);
          expect(config.log.warn).toHaveBeenCalledWith(7, ignored(other));
        }
      );
    });

    it('should warn and omit a fetched remote that is initialized under another name than requested', async () => {
      const result = await getRemoteEntry(url('v2'), 'team/mfe2');

      expect(result.isPresent()).toBe(false);
      expect(config.log.warn).toHaveBeenCalledWith(7, ignored(url('v2')));
    });
  });

  it('should return a fetched remote that is not initialized when given no name', async () => {
    const result = await getRemoteEntry(
      mockScopeUrl_MFE1({ folder: 'v2', file: 'remoteEntry.json' })
    );

    expect(result.isPresent()).toBe(true);
    expect(result.get()!.override).toBeUndefined();
  });

  describe('integrity', () => {
    it('should pass integrity to provider when remote is given as object with integrity', async () => {
      await getRemoteEntry(`${mockScopeUrl_MFE1()}remoteEntry.json`, {
        name: 'team/mfe1',
        integrity: 'sha384-AAA',
      });

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1()}remoteEntry.json`,
        { integrity: 'sha384-AAA' }
      );
    });

    it('should pass no integrity when the remote has none', async () => {
      await getRemoteEntry(`${mockScopeUrl_MFE1()}remoteEntry.json`, 'team/mfe1');

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1()}remoteEntry.json`,
        {}
      );
    });

    it('should accept an integrity-only ref (no name)', async () => {
      await getRemoteEntry(`${mockScopeUrl_MFE1()}remoteEntry.json`, {
        integrity: 'sha384-AAA',
      });

      expect(adapters.remoteEntryProvider.provide).toHaveBeenCalledWith(
        `${mockScopeUrl_MFE1()}remoteEntry.json`,
        { integrity: 'sha384-AAA' }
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

    await getRemoteEntry(`${mockScopeUrl_MFE1()}remoteEntry.json`, 'team/mfe1');

    expect(adapters.sse.watchRemoteBuilds).toHaveBeenCalledWith(
      `${mockScopeUrl_MFE1()}@angular-architects/native-federation:build-notifications`,
      5
    );
  });
});
