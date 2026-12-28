import type { NativeFederationResult } from './init-federation.contract';
import type { NFOptions } from './2.app/config/config.contract';
import type { ModeDevtoolsConfig } from './2.app/config/mode.contract';
import type { FederationManifest } from './1.domain';
import { createInitFlow } from './2.app/flows/init.flow';
import { createInitRemoteEntryFlow } from './2.app/flows/init-remote-entry.flow';
import { INIT_FLOW_FACTORY } from './5.di/init.factory';
import { createDriving } from './5.di/driving.factory';
import { createConfigHandlers } from './5.di/config.factory';
import { createFederationResult, createStateDump } from './5.di/federation-result.factory';

type InitFederation = (
  remotesOrManifestUrl: string | FederationManifest,
  options?: NFOptions
) => Promise<NativeFederationResult>;

export const createInitFederation =
  (defaults: Pick<ModeDevtoolsConfig, 'loadImportGraphFn'> = {}): InitFederation =>
  (remotesOrManifestUrl, options = {}) => {
    const loadImportGraphFn = options.devtools?.loadImportGraphFn ?? defaults.loadImportGraphFn;
    const factory = INIT_FLOW_FACTORY(
      createDriving(
        createConfigHandlers({ ...options, devtools: { ...options.devtools, loadImportGraphFn } })
      )
    );
    const { adapters, config } = factory;
    const initFlow = createInitFlow(factory);
    const initRemoteEntryFlow = createInitRemoteEntryFlow(factory);

    return initFlow(remotesOrManifestUrl)
      .then(access => createFederationResult({ config, adapters, ...access, initRemoteEntryFlow }))
      .catch(e => {
        createStateDump(config, adapters)(`[init] STATE DUMP`);
        return Promise.reject(e);
      });
  };
