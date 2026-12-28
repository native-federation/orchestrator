import type { ConfigContract, NFOptions } from 'lib/core/2.app/config/config.contract';
import { createImportMapConfig } from 'lib/core/4.config/import-map/import-map.config';
import { createHostConfig } from 'lib/core/4.config/host/host.config';
import { createLogConfig } from 'lib/core/4.config/logging/log.config';
import { createStorageConfig } from 'lib/core/4.config/storage/storage.config';
import { createModeConfig } from 'lib/core/4.config/mode/mode.config';

export const createConfigHandlers = (overrides: NFOptions): ConfigContract => {
  const logConfig = createLogConfig(overrides);
  const modeConfig = createModeConfig(overrides, logConfig.log);
  return {
    ...createImportMapConfig(overrides),
    ...createHostConfig(overrides),
    ...logConfig,
    ...createStorageConfig(
      overrides,
      logConfig.log,
      modeConfig.devtools.enable,
      modeConfig.devtools.exposeState
    ),
    ...modeConfig,
  };
};
