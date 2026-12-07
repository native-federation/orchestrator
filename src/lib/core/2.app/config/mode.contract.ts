import type { FederationInfo, RemoteEntry } from 'lib/core/1.domain';

export type ModeProfileConfig = {
  latestSharedExternal: boolean;
  skipInvalidExternalVersions: boolean;
  overrideCachedRemotes: 'always' | 'never' | 'init-only';
  overrideCachedRemotesIfURLMatches: boolean;
  cacheTag?: string;
  mergeManifests?: boolean;
  /** @deprecated Use `devtools.preferDevBuilds`. */
  enableDebugging?: boolean;
};

export type ModeDevtoolsConfig = {
  enable: boolean;
  preferDevBuilds: boolean;
  transformRemoteEntryFn?: TransformRemoteEntry;
};

export type ModeStrictnessConfig = {
  strictRemoteEntry: boolean;
  strictExternalCompatibility: boolean;
  strictExternalSameVersionCompatibility: boolean;
  strictExternalVersion: boolean;
  strictImportMap: boolean;
};

export type ModeConfig = {
  strict: ModeStrictnessConfig;
  profile: ModeProfileConfig;
  devtools: ModeDevtoolsConfig;
  convertLegacyRemoteEntryFn?: ConvertLegacyRemoteEntry;
};

export type ModeOptions = {
  strict?:
    | (Partial<ModeStrictnessConfig> & {
        /** @deprecated Removed in 4.8.0 and ignored: a package always runs from one build. */
        strictEntryPointCoverage?: boolean;
      })
    | boolean;
  profile?: Partial<ModeProfileConfig> & {
    /** @deprecated Removed in 4.8.0 and ignored: a package always runs from one build. */
    scopeUncoveredEntrypoints?: boolean;
  };
  devtools?: Partial<ModeDevtoolsConfig>;
  convertLegacyRemoteEntryFn?: ConvertLegacyRemoteEntry;
};

export type TransformRemoteEntry = (entry: RemoteEntry) => RemoteEntry | Promise<RemoteEntry>;

export type ConvertLegacyRemoteEntry = (legacy: { $version?: string }) => FederationInfo;
