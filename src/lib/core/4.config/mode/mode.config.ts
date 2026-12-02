import type { ModeConfig, ModeOptions } from 'lib/core/2.app/config/mode.contract';
import type { LogHandler } from 'lib/core/2.app/config/log.contract';
import { defaultProfile } from './default.profile';

export const createModeConfig = (override: ModeOptions, log?: LogHandler): ModeConfig => {
  const enableDevtools = override.devtools?.enable ?? true;
  if (!enableDevtools) {
    const ignored = [
      override.devtools?.transformRemoteEntryFn && 'devtools.transformRemoteEntryFn',
      override.devtools?.preferDevBuilds &&
        !override.profile?.enableDebugging &&
        'devtools.preferDevBuilds',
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
    feature: {
      convertFlatSharedInfo: override.feature?.convertFlatSharedInfo ?? false,
    },
    devtools: {
      enable: enableDevtools,
      // The deprecated profile.enableDebugging was the 4.10 switch for dev precedence and keeps working on its own.
      preferDevBuilds:
        (enableDevtools && (override.devtools?.preferDevBuilds ?? false)) ||
        (override.profile?.enableDebugging ?? false),
      transformRemoteEntryFn: override.devtools?.transformRemoteEntryFn,
    },
  };
};
