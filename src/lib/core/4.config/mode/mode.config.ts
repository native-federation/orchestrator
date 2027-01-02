import type { ModeConfig, ModeOptions } from 'lib/core/2.app/config/mode.contract';
import type { LogHandler } from 'lib/core/2.app/config/log.contract';
import { defaultProfile } from './default.profile';

export const createModeConfig = (override: ModeOptions, log?: LogHandler): ModeConfig => {
  const enableDevtools = override.devtools?.enable ?? true;
  if (!enableDevtools) {
    const ignored = [
      override.devtools?.transformRemoteEntryFn && 'devtools.transformRemoteEntryFn',
      override.devtools?.preferDevBuilds && 'devtools.preferDevBuilds',
    ].filter(Boolean);
    if (ignored.length > 0) {
      log?.warn(1, `${ignored.join(' and ')} ignored because devtools.enable is false.`);
    }
  }
  const strictnessConfig =
    typeof override.strict === 'boolean'
      ? {
          strictRemoteEntry: override.strict,
          strictExternalCompatibility: override.strict,
          strictExternalSameVersionCompatibility: override.strict,
          strictExternalVersion: override.strict,
          strictImportMap: override.strict,
        }
      : {
          strictRemoteEntry: override.strict?.strictRemoteEntry ?? false,
          strictExternalCompatibility: override.strict?.strictExternalCompatibility ?? false,
          strictExternalSameVersionCompatibility:
            override.strict?.strictExternalSameVersionCompatibility ?? false,
          strictExternalVersion: override.strict?.strictExternalVersion ?? false,
          strictImportMap: override.strict?.strictImportMap ?? false,
        };

  return {
    strict: strictnessConfig,
    profile: { ...defaultProfile, ...(override.profile ?? {}) },
    devtools: {
      enable: enableDevtools,
      exposeState: enableDevtools && (override.devtools?.exposeState ?? true),
      importGraph: enableDevtools && (override.devtools?.importGraph ?? true),
      preferDevBuilds: enableDevtools && (override.devtools?.preferDevBuilds ?? false),
      transformRemoteEntryFn: override.devtools?.transformRemoteEntryFn,
    },
    convertLegacyRemoteEntryFn: override.convertLegacyRemoteEntryFn,
    fetchTimeoutMs: override.fetchTimeoutMs ?? 30_000,
  };
};
