import { cachingProfile } from './caching.profile';
import { defaultProfile } from './default.profile';
import { createModeConfig } from './mode.config';
import { createMockLogHandler } from 'lib/testing/handlers/log.handler';

describe('config.mode', () => {
  it('should set balanced caching when default profile is chosen', () => {
    const config = createModeConfig({ profile: defaultProfile });
    expect(config.profile).toEqual({
      latestSharedExternal: false,
      skipInvalidExternalVersions: false,
      overrideCachedRemotes: 'init-only',
      overrideCachedRemotesIfURLMatches: false,
      mergeManifests: true,
    });
  });
  it('should set most optimal caching when caching profile is chosen', () => {
    const config = createModeConfig({ profile: cachingProfile });
    expect(config.profile).toEqual({
      latestSharedExternal: false,
      skipInvalidExternalVersions: false,
      overrideCachedRemotes: 'never',
      overrideCachedRemotesIfURLMatches: false,
      mergeManifests: true,
    });
  });

  it('should set the default profile when no profile is specified', () => {
    const config = createModeConfig({});
    expect(config.profile).toEqual(defaultProfile);
  });

  it('should set strict: false by default', () => {
    const config = createModeConfig({});
    expect(config.strict).toEqual({
      strictRemoteEntry: false,
      strictExternalCompatibility: false,
      strictExternalSameVersionCompatibility: false,
      strictExternalVersion: false,
      strictImportMap: false,
    });
  });

  it('should expand a strict: true shorthand to every strict flag', () => {
    const config = createModeConfig({ strict: true });
    expect(config.strict).toEqual({
      strictRemoteEntry: true,
      strictExternalCompatibility: true,
      strictExternalSameVersionCompatibility: true,
      strictExternalVersion: true,
      strictImportMap: true,
    });
  });

  it('should enable devtools by default', () => {
    expect(createModeConfig({}).devtools.enable).toBe(true);
  });

  it('should disable devtools through devtools.enable: false', () => {
    expect(createModeConfig({ devtools: { enable: false } }).devtools.enable).toBe(false);
  });

  it('should expose the state unless devtools or devtools.exposeState are off', () => {
    expect(createModeConfig({}).devtools.exposeState).toBe(true);
    expect(createModeConfig({ devtools: { exposeState: false } }).devtools.exposeState).toBe(false);
    expect(
      createModeConfig({ devtools: { enable: false, exposeState: true } }).devtools.exposeState
    ).toBe(false);
  });

  it('should leave dev precedence off unless asked for', () => {
    expect(createModeConfig({}).devtools.preferDevBuilds).toBe(false);
  });

  // preferDevBuilds is a devtool like the rest of the group: `enable` gates it.
  it('should only apply preferDevBuilds with devtools enabled', () => {
    expect(
      createModeConfig({ devtools: { enable: false, preferDevBuilds: true } }).devtools
        .preferDevBuilds
    ).toBe(false);
    expect(
      createModeConfig({ devtools: { enable: true, preferDevBuilds: true } }).devtools
        .preferDevBuilds
    ).toBe(true);
  });

  it('should warn about devtools options that devtools.enable: false switches off', () => {
    const log = createMockLogHandler();
    createModeConfig(
      {
        devtools: { enable: false, transformRemoteEntryFn: entry => entry, preferDevBuilds: true },
      },
      log
    );

    expect(log.warn).toHaveBeenCalledWith(
      1,
      'devtools.transformRemoteEntryFn and devtools.preferDevBuilds ignored because devtools.enable is false.'
    );
  });

  // Not under devtools: devtools.enable: false must not switch off reading old remotes.
  it('should copy convertLegacyRemoteEntryFn through', () => {
    const convert = vi.fn();

    expect(
      createModeConfig({ convertLegacyRemoteEntryFn: convert }).convertLegacyRemoteEntryFn
    ).toBe(convert);
    expect(
      createModeConfig({ convertLegacyRemoteEntryFn: convert, devtools: { enable: false } })
        .convertLegacyRemoteEntryFn
    ).toBe(convert);
    expect(createModeConfig({}).convertLegacyRemoteEntryFn).toBeUndefined();
  });

  it('should keep a fetchTimeoutMs of 0, which switches the limit off', () => {
    expect(createModeConfig({ fetchTimeoutMs: 0 }).fetchTimeoutMs).toBe(0);
    expect(createModeConfig({ fetchTimeoutMs: undefined }).fetchTimeoutMs).toBe(30_000);
  });

  it('should not warn when devtools are enabled or no devtools option is set', () => {
    const log = createMockLogHandler();
    createModeConfig({ devtools: { transformRemoteEntryFn: entry => entry } }, log);
    createModeConfig({ devtools: { enable: false, preferDevBuilds: false } }, log);
    createModeConfig({}, log);

    expect(log.warn).not.toHaveBeenCalled();
  });
});
