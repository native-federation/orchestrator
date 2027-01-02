import type { FederationInfo, FetchedRemoteEntry } from 'lib/core/1.domain';

export type ModeProfileConfig = {
  latestSharedExternal: boolean;
  skipInvalidExternalVersions: boolean;
  overrideCachedRemotes: 'always' | 'never' | 'init-only';
  overrideCachedRemotesIfURLMatches: boolean;
  cacheTag?: string;
  mergeManifests?: boolean;
};

export type ModeDevtoolsConfig = {
  enable: boolean;
  exposeState: boolean;
  importGraph: boolean;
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
  fetchTimeoutMs: number;
};

export type ModeOptions = {
  strict?: Partial<ModeStrictnessConfig> | boolean;
  profile?: Partial<ModeProfileConfig>;
  devtools?: Partial<ModeDevtoolsConfig>;
  convertLegacyRemoteEntryFn?: ConvertLegacyRemoteEntry;
  fetchTimeoutMs?: number;
};

export type TransformRemoteEntry = (
  entry: FetchedRemoteEntry
) => FetchedRemoteEntry | Promise<FetchedRemoteEntry>;

export type ConvertLegacyRemoteEntry = (legacy: { $version?: string }) => FederationInfo;
